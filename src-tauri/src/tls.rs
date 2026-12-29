use std::collections::BTreeSet;
use std::fmt;
use std::fs;
use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime};

use base64::Engine;
use rcgen::string::Ia5String;
use rcgen::{
    BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose, IsCa,
    Issuer, KeyPair, KeyUsagePurpose, PKCS_ECDSA_P256_SHA256, SanType, SerialNumber,
};
use rustls::ServerConfig;
use rustls::crypto::ring;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::server::{ClientHello, ResolvesServerCert};
use rustls::sign::CertifiedKey;
use thiserror::Error;
use uuid::Uuid;

/// Frozen ADR-0006 HTTPS port for the LAN Operator Pilot PWA.
pub const HTTPS_PORT: u16 = 3443;

/// Frozen ADR-0006 mDNS hostname advertised on the LAN / SoftAP.
pub const MDNS_HOSTNAME: &str = "fotobudka.local";

/// Default Windows Wi-Fi Direct Legacy SoftAP IPv4 address (`ADR-0007`).
pub const HOTSPOT_DEFAULT_IPV4: Ipv4Addr = Ipv4Addr::new(192, 168, 137, 1);

const CA_CERT_FILENAME: &str = "ca.crt";
const CA_KEY_FILENAME: &str = "ca.key";
const CA_COMMON_NAME: &str = "Magiczny Moment Local CA";
const ORGANIZATION_NAME: &str = "Magiczny Moment Event";
const COUNTRY_CODE: &str = "PL";
const SECONDS_PER_DAY: u64 = 24 * 60 * 60;
const CA_VALIDITY_DAYS: u64 = 3650;
/// 1 day backdate + 365 days forward = 366 days total (<= 398-day Apple HT211025 limit).
const LEAF_VALIDITY_DAYS: u64 = 365;

/// Structured errors returned by local CA / dynamic TLS management.
#[derive(Debug, Error)]
pub enum TlsError {
    #[error("TLS I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("certificate generation error: {0}")]
    Rcgen(#[from] rcgen::Error),

    #[error("TLS configuration error: {0}")]
    Rustls(#[from] rustls::Error),

    #[error("TLS certificate resolver lock poisoned")]
    LockPoisoned,
}

/// Persistent local Root CA stored under `%LOCALAPPDATA%\...\tls\`.
#[derive(Clone)]
pub struct PersistentCa {
    pub cert_pem: String,
    pub key_pem: String,
    pub cert_der: Vec<u8>,
    pub dir: PathBuf,
}

impl fmt::Debug for PersistentCa {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PersistentCa")
            .field("cert_pem_len", &self.cert_pem.len())
            .field("key_pem", &"[REDACTED]")
            .field("cert_der_len", &self.cert_der.len())
            .field("dir", &self.dir)
            .finish()
    }
}

/// Runtime certificate resolver supporting lock-free-friendly hot swaps when LAN/SoftAP IPs change.
#[derive(Debug)]
pub struct DynamicCertResolver {
    current_key: RwLock<Arc<CertifiedKey>>,
    active_ips: RwLock<BTreeSet<Ipv4Addr>>,
}

impl DynamicCertResolver {
    pub fn new(initial_key: Arc<CertifiedKey>, initial_ips: BTreeSet<Ipv4Addr>) -> Self {
        Self {
            current_key: RwLock::new(initial_key),
            active_ips: RwLock::new(initial_ips),
        }
    }

    /// Returns the currently active leaf certificate/key bundle.
    pub fn current_key(&self) -> Option<Arc<CertifiedKey>> {
        self.current_key.read().ok().map(|guard| Arc::clone(&guard))
    }

    /// Returns a snapshot of the IPv4 set currently embedded in the active leaf certificate.
    pub fn active_ips(&self) -> Result<BTreeSet<Ipv4Addr>, TlsError> {
        let guard = self.active_ips.read().map_err(|_| TlsError::LockPoisoned)?;
        Ok(guard.clone())
    }

    /// Atomically swaps the active leaf key and recorded IPv4 set.
    pub fn swap(
        &self,
        new_key: Arc<CertifiedKey>,
        new_ips: BTreeSet<Ipv4Addr>,
    ) -> Result<(), TlsError> {
        let mut key_guard = self
            .current_key
            .write()
            .map_err(|_| TlsError::LockPoisoned)?;
        let mut ips_guard = self
            .active_ips
            .write()
            .map_err(|_| TlsError::LockPoisoned)?;
        *key_guard = new_key;
        *ips_guard = new_ips;
        Ok(())
    }
}

impl ResolvesServerCert for DynamicCertResolver {
    fn resolve(&self, _client_hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        self.current_key()
    }
}

/// High-level local HTTPS certificate manager backed by a persistent Root CA and dynamic leaf.
#[derive(Debug)]
pub struct TlsManager {
    ca: PersistentCa,
    resolver: Arc<DynamicCertResolver>,
}

impl TlsManager {
    /// Loads or initializes the persistent Root CA in `tls_dir` and issues the initial leaf cert.
    pub fn init(tls_dir: &Path) -> Result<Self, TlsError> {
        let ca = Self::load_or_create_ca(tls_dir)?;
        let lan_ips = collect_local_ipv4s();
        let initial_key = Self::issue_leaf_certified_key(&ca, &lan_ips)?;
        let resolver = Arc::new(DynamicCertResolver::new(initial_key, lan_ips));
        Ok(Self { ca, resolver })
    }

    /// Loads `ca.crt` + `ca.key` if both exist and parse cleanly; otherwise generates and persists a new ECDSA P-256 CA.
    pub fn load_or_create_ca(tls_dir: &Path) -> Result<PersistentCa, TlsError> {
        fs::create_dir_all(tls_dir)?;

        let cert_path = tls_dir.join(CA_CERT_FILENAME);
        let key_path = tls_dir.join(CA_KEY_FILENAME);

        if cert_path.is_file()
            && key_path.is_file()
            && let Some(existing) = try_load_existing_ca(tls_dir, &cert_path, &key_path)
        {
            return Ok(existing);
        }

        let ca_key = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256)?;
        let params = build_ca_params();
        let ca_cert = params.self_signed(&ca_key)?;

        let cert_pem = ca_cert.pem();
        let cert_der = ca_cert.der().to_vec();
        let key_pem = ca_key.serialize_pem();

        write_file_atomic(&cert_path, &cert_pem)?;
        write_file_atomic(&key_path, &key_pem)?;

        Ok(PersistentCa {
            cert_pem,
            key_pem,
            cert_der,
            dir: tls_dir.to_path_buf(),
        })
    }

    /// Issues an ephemeral in-memory ECDSA P-256 leaf certificate signed by `ca` for `fotobudka.local`, `localhost`, loopback, SoftAP, and all active LAN IPv4 addresses.
    pub fn issue_leaf_certified_key(
        ca: &PersistentCa,
        lan_ips: &BTreeSet<Ipv4Addr>,
    ) -> Result<Arc<CertifiedKey>, TlsError> {
        let ca_key = KeyPair::from_pem(&ca.key_pem)?;
        let issuer = Issuer::from_ca_cert_pem(&ca.cert_pem, ca_key)?;

        let params = build_leaf_params(lan_ips)?;
        let leaf_key = KeyPair::generate_for(&PKCS_ECDSA_P256_SHA256)?;
        let leaf = params.signed_by(&leaf_key, &issuer)?;

        let certified_key = CertifiedKey::from_der(
            vec![CertificateDer::from(leaf.der().to_vec())],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(leaf_key.serialize_der())),
            &ring_crypto_provider(),
        )?;

        Ok(Arc::new(certified_key))
    }

    /// Builds a `ring`-backed `rustls::ServerConfig` wired to the hot-swappable `DynamicCertResolver`.
    pub fn build_server_config(&self) -> Result<Arc<ServerConfig>, TlsError> {
        let provider = Arc::new(ring_crypto_provider());
        let mut config = ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .with_no_client_auth()
            .with_cert_resolver(Arc::clone(&self.resolver) as Arc<dyn ResolvesServerCert>);
        config.alpn_protocols = vec![b"http/1.1".to_vec()];
        Ok(Arc::new(config))
    }

    /// Re-scans local IPv4 addresses (plus any `extra_ips`), reissuing and hot-swapping the leaf cert if the IP set changed.
    pub fn refresh_if_ips_changed(
        &self,
        extra_ips: &[Ipv4Addr],
    ) -> Result<(bool, BTreeSet<Ipv4Addr>), TlsError> {
        let mut desired_ips = collect_local_ipv4s();
        for &ip in extra_ips {
            if is_usable_lan_ipv4(ip) {
                desired_ips.insert(ip);
            }
        }

        let current_ips = self.resolver.active_ips()?;
        if current_ips == desired_ips {
            return Ok((false, desired_ips));
        }

        let new_key = Self::issue_leaf_certified_key(&self.ca, &desired_ips)?;
        self.resolver.swap(new_key, desired_ips.clone())?;
        Ok((true, desired_ips))
    }

    /// Returns the public Root CA certificate PEM (`ca.crt` only — never exposes `ca.key`).
    pub fn ca_cert_pem(&self) -> &str {
        &self.ca.cert_pem
    }

    /// Returns a cloned handle to the underlying dynamic certificate resolver.
    #[cfg(test)]
    pub fn resolver(&self) -> Arc<DynamicCertResolver> {
        Arc::clone(&self.resolver)
    }
}

/// Pure-Rust `ring` CryptoProvider (avoids `aws-lc-sys` CMake/NASM build dependency on Windows MSVC).
#[allow(deprecated)]
fn ring_crypto_provider() -> rustls::crypto::CryptoProvider {
    ring::default_provider()
}

/// Virtual/tunnel/loopback interface keywords excluded from LAN/mDNS/TLS discovery
/// (prevents leaking dead `vEthernet (Default Switch)` / WSL / VPN IPs like `172.27.96.1`).
const VIRTUAL_INTERFACE_PATTERNS: [&str; 11] = [
    "vethernet",
    "wsl",
    "docker",
    "hyper-v",
    "virtualbox",
    "vmware",
    "vboxnet",
    "tailscale",
    "zerotier",
    "nordlynx",
    "loopback",
];

/// Returns `true` if `name` belongs to a virtual hypervisor/container/VPN/loopback adapter
/// that should never be advertised as a photobooth LAN/SoftAP endpoint.
pub fn is_virtual_interface_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    VIRTUAL_INTERFACE_PATTERNS
        .iter()
        .any(|pattern| lower.contains(pattern))
}

/// Collects all usable non-loopback, non-link-local, non-multicast local IPv4 addresses,
/// excluding virtual hypervisor/WSL/Docker/VPN adapters.
pub fn collect_local_ipv4s() -> BTreeSet<Ipv4Addr> {
    let Ok(interfaces) = if_addrs::get_if_addrs() else {
        return BTreeSet::new();
    };

    interfaces
        .into_iter()
        .filter(|iface| !is_virtual_interface_name(&iface.name))
        .filter_map(|iface| match iface.addr {
            if_addrs::IfAddr::V4(v4) if is_usable_lan_ipv4(v4.ip) => Some(v4.ip),
            _ => None,
        })
        .collect()
}

fn is_usable_lan_ipv4(ip: Ipv4Addr) -> bool {
    !ip.is_loopback()
        && !ip.is_unspecified()
        && !ip.is_link_local()
        && !ip.is_multicast()
        && !ip.is_broadcast()
}

fn try_load_existing_ca(tls_dir: &Path, cert_path: &Path, key_path: &Path) -> Option<PersistentCa> {
    let cert_pem = fs::read_to_string(cert_path).ok()?;
    let key_pem = fs::read_to_string(key_path).ok()?;

    let key_pair = KeyPair::from_pem(&key_pem).ok()?;
    let _issuer = Issuer::from_ca_cert_pem(&cert_pem, key_pair).ok()?;
    let cert_der = decode_cert_pem_to_der(&cert_pem)?;

    Some(PersistentCa {
        cert_pem,
        key_pem,
        cert_der,
        dir: tls_dir.to_path_buf(),
    })
}

fn decode_cert_pem_to_der(pem: &str) -> Option<Vec<u8>> {
    let mut in_block = false;
    let mut b64 = String::new();

    for line in pem.lines() {
        let trimmed = line.trim();
        if trimmed == "-----BEGIN CERTIFICATE-----" {
            in_block = true;
            continue;
        }
        if trimmed == "-----END CERTIFICATE-----" {
            break;
        }
        if in_block {
            b64.push_str(trimmed);
        }
    }

    if b64.is_empty() {
        return None;
    }

    base64::engine::general_purpose::STANDARD.decode(&b64).ok()
}

fn build_ca_params() -> CertificateParams {
    let mut params = CertificateParams::default();
    params.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    params.key_usages = vec![KeyUsagePurpose::KeyCertSign, KeyUsagePurpose::CrlSign];
    params.use_authority_key_identifier_extension = false;
    params.serial_number = Some(random_positive_serial());

    let now = SystemTime::now();
    params.not_before = now
        .checked_sub(Duration::from_secs(SECONDS_PER_DAY))
        .unwrap_or(now)
        .into();
    params.not_after = now
        .checked_add(Duration::from_secs(CA_VALIDITY_DAYS * SECONDS_PER_DAY))
        .unwrap_or(now)
        .into();
    params.distinguished_name = build_distinguished_name(CA_COMMON_NAME);

    params
}

fn build_leaf_params(lan_ips: &BTreeSet<Ipv4Addr>) -> Result<CertificateParams, TlsError> {
    let mut params = CertificateParams::default();
    params.is_ca = IsCa::ExplicitNoCa;
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    params.use_authority_key_identifier_extension = true;
    params.serial_number = Some(random_positive_serial());

    let now = SystemTime::now();
    params.not_before = now
        .checked_sub(Duration::from_secs(SECONDS_PER_DAY))
        .unwrap_or(now)
        .into();
    params.not_after = now
        .checked_add(Duration::from_secs(LEAF_VALIDITY_DAYS * SECONDS_PER_DAY))
        .unwrap_or(now)
        .into();
    params.distinguished_name = build_distinguished_name(MDNS_HOSTNAME);

    let mut unique_ips = BTreeSet::new();
    unique_ips.insert(Ipv4Addr::LOCALHOST);
    unique_ips.insert(HOTSPOT_DEFAULT_IPV4);
    for &ip in lan_ips {
        unique_ips.insert(ip);
    }

    let mut sans = Vec::with_capacity(2 + unique_ips.len());
    sans.push(SanType::DnsName(Ia5String::try_from(MDNS_HOSTNAME)?));
    sans.push(SanType::DnsName(Ia5String::try_from("localhost")?));
    for ip in unique_ips {
        sans.push(SanType::IpAddress(IpAddr::V4(ip)));
    }
    params.subject_alt_names = sans;

    Ok(params)
}

fn build_distinguished_name(common_name: &str) -> DistinguishedName {
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, common_name);
    dn.push(DnType::OrganizationName, ORGANIZATION_NAME);
    dn.push(DnType::CountryName, COUNTRY_CODE);
    dn
}

fn random_positive_serial() -> SerialNumber {
    let mut bytes = *Uuid::new_v4().as_bytes();
    bytes[0] &= 0x7F;
    if bytes[0] == 0 {
        bytes[0] = 1;
    }
    SerialNumber::from_slice(&bytes)
}

fn write_file_atomic(target: &Path, content: &str) -> Result<(), std::io::Error> {
    let file_name = target
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("tls-file");
    let tmp_path = target.with_file_name(format!("{file_name}.tmp"));

    fs::write(&tmp_path, content.as_bytes())?;

    if let Err(rename_err) = fs::rename(&tmp_path, target) {
        if target.exists() {
            fs::remove_file(target)?;
            fs::rename(&tmp_path, target)?;
        } else {
            let _ = fs::remove_file(&tmp_path);
            return Err(rename_err);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempTlsDir(PathBuf);

    impl TempTlsDir {
        fn create() -> Result<Self, std::io::Error> {
            let dir = std::env::temp_dir().join(format!("magicphotobooth-tls-{}", Uuid::new_v4()));
            fs::create_dir_all(&dir)?;
            Ok(Self(dir))
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempTlsDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn generates_valid_ca_and_leaf_within_398_days() -> Result<(), Box<dyn std::error::Error>> {
        let dir = TempTlsDir::create()?;
        let manager = TlsManager::init(dir.path())?;

        let ca_pem = manager.ca_cert_pem();
        assert!(ca_pem.starts_with("-----BEGIN CERTIFICATE-----"));
        assert!(ca_pem.contains("-----END CERTIFICATE-----"));
        assert!(!ca_pem.contains("PRIVATE KEY"));

        let leaf_params = build_leaf_params(&BTreeSet::new())?;
        let validity = leaf_params.not_after - leaf_params.not_before;
        assert!(
            validity.whole_days() <= 397,
            "leaf validity {} days must not exceed 397 days (Apple HT211025 398-day cap)",
            validity.whole_days()
        );
        assert!(validity.whole_days() >= 365);

        let server_config = manager.build_server_config()?;
        assert_eq!(server_config.alpn_protocols, vec![b"http/1.1".to_vec()]);
        Ok(())
    }

    #[test]
    fn reloads_existing_ca_without_regenerating() -> Result<(), Box<dyn std::error::Error>> {
        let dir = TempTlsDir::create()?;
        let first = TlsManager::load_or_create_ca(dir.path())?;
        let second = TlsManager::load_or_create_ca(dir.path())?;

        assert_eq!(first.cert_pem, second.cert_pem);
        assert_eq!(first.key_pem, second.key_pem);
        assert_eq!(first.cert_der, second.cert_der);
        Ok(())
    }

    #[test]
    fn dynamic_resolver_swaps_leaf_on_ip_change() -> Result<(), Box<dyn std::error::Error>> {
        let dir = TempTlsDir::create()?;
        let manager = TlsManager::init(dir.path())?;

        let before = manager
            .resolver()
            .current_key()
            .ok_or("missing initial certified key")?;

        let extra_ip = Ipv4Addr::new(10, 250, 250, 42);
        let (changed, ips) = manager.refresh_if_ips_changed(&[extra_ip])?;
        assert!(changed);
        assert!(ips.contains(&extra_ip));

        let after = manager
            .resolver()
            .current_key()
            .ok_or("missing swapped certified key")?;
        assert!(!Arc::ptr_eq(&before, &after));
        assert_ne!(before.cert[0], after.cert[0]);

        let (changed_again, _) = manager.refresh_if_ips_changed(&[extra_ip])?;
        assert!(!changed_again);

        let _as_trait: Arc<dyn ResolvesServerCert> = manager.resolver();
        Ok(())
    }

    #[test]
    fn filters_virtual_and_vpn_interface_names() {
        for blocked in [
            "vEthernet (Default Switch)",
            "vEthernet (WSL (Hyper-V firewall))",
            "Hyper-V Virtual Ethernet Adapter",
            "DockerNAT",
            "docker0",
            "VMware Network Adapter VMnet8",
            "VirtualBox Host-Only Ethernet Adapter",
            "vboxnet0",
            "Tailscale",
            "ZeroTier One [abcdef]",
            "NordLynx",
            "Loopback Pseudo-Interface 1",
        ] {
            assert!(
                is_virtual_interface_name(blocked),
                "expected virtual interface '{blocked}' to be filtered out"
            );
        }

        for allowed in [
            "Wi-Fi",
            "Ethernet",
            "Ethernet 2",
            "Local Area Connection* 11",
            "Połączenie lokalne* 12",
            "Microsoft Wi-Fi Direct Virtual Adapter",
        ] {
            assert!(
                !is_virtual_interface_name(allowed),
                "expected real/SoftAP interface '{allowed}' to remain allowed"
            );
        }
    }
}
