use std::collections::BTreeSet;
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use mdns_sd::{IfKind, ServiceDaemon, ServiceInfo};

/// Frozen ADR-0006 mDNS service type for the local HTTPS Operator Pilot.
pub const MDNS_SERVICE_TYPE: &str = "_https._tcp.local.";

/// Human-readable mDNS service instance name.
pub const MDNS_INSTANCE_NAME: &str = "Magiczny Moment Fotobudka";

/// Fully-qualified mDNS host name (trailing dot required by `mdns-sd`).
pub const MDNS_HOST_FQDN: &str = "fotobudka.local.";

const UNREGISTER_TIMEOUT: Duration = Duration::from_millis(250);
const SHUTDOWN_TIMEOUT: Duration = Duration::from_millis(500);

fn is_advertisable_ipv4(ip: Ipv4Addr) -> bool {
    !ip.is_loopback()
        && !ip.is_unspecified()
        && !ip.is_link_local()
        && !ip.is_multicast()
        && !ip.is_broadcast()
}

/// Computes the exact explicit IPv4 list to bind and advertise in mDNS.
///
/// - When `pinned_ip = Some(softap_ip)` (usable IPv4), returns **only** `[IpAddr::V4(softap_ip)]`
///   so `fotobudka.local.` never leaks home Wi-Fi or virtual adapter IPs to SoftAP phones.
/// - When `pinned_ip = None`, returns all usable IPv4 addresses from `ips`.
pub fn resolve_advertised_ips(
    ips: &BTreeSet<Ipv4Addr>,
    pinned_ip: Option<Ipv4Addr>,
) -> Vec<IpAddr> {
    if let Some(ip) = pinned_ip.filter(|&ip| is_advertisable_ipv4(ip)) {
        return vec![IpAddr::V4(ip)];
    }

    ips.iter()
        .copied()
        .filter(|&ip| is_advertisable_ipv4(ip))
        .map(IpAddr::V4)
        .collect()
}

/// Local mDNS responder announcing `fotobudka.local.` (`_https._tcp.local.`) over explicit IPv4 LAN/SoftAP interfaces.
pub struct MdnsAdvertiser {
    daemon: Option<ServiceDaemon>,
    port: u16,
    registered_fullname: Option<String>,
}

impl MdnsAdvertiser {
    /// Starts the `mdns-sd` daemon in unpinned LAN mode across the provided filtered IPv4 addresses.
    #[allow(dead_code)]
    pub fn start(port: u16, ips: &BTreeSet<Ipv4Addr>) -> Result<Self, String> {
        Self::start_with_mode(port, ips, None)
    }

    /// Starts the `mdns-sd` daemon bound strictly to either `pinned_ip` (SoftAP mode) or explicit `ips` (LAN mode),
    /// without `.enable_addr_auto()` so multi-homed/virtual interfaces never leak into `fotobudka.local.`.
    pub fn start_with_mode(
        port: u16,
        ips: &BTreeSet<Ipv4Addr>,
        pinned_ip: Option<Ipv4Addr>,
    ) -> Result<Self, String> {
        let target_ips = resolve_advertised_ips(ips, pinned_ip);
        if target_ips.is_empty() {
            return Err("Brak aktywnych interfejsów IPv4 do ogłoszenia usługi mDNS.".to_owned());
        }

        let daemon = ServiceDaemon::new()
            .map_err(|err| format!("Nie udało się uruchomić demona mDNS: {err}"))?;

        daemon
            .disable_interface(IfKind::All)
            .map_err(|err| format!("Nie udało się wyłączyć domyślnych interfejsów mDNS: {err}"))?;

        for &addr in &target_ips {
            daemon
                .enable_interface(IfKind::Addr(addr))
                .map_err(|err| format!("Nie udało się włączyć interfejsu mDNS {addr}: {err}"))?;
        }

        let mut advertiser = Self {
            daemon: Some(daemon),
            port,
            registered_fullname: None,
        };
        advertiser.register_explicit_ips(&target_ips)?;
        Ok(advertiser)
    }

    /// Registers the `_https._tcp.local.` service record strictly for `target_ips` (no `.enable_addr_auto()`).
    fn register_explicit_ips(&mut self, target_ips: &[IpAddr]) -> Result<(), String> {
        let daemon = self
            .daemon
            .as_ref()
            .ok_or_else(|| "Demon mDNS nie jest uruchomiony".to_owned())?;

        let properties: [(&str, &str); 2] = [("path", "/"), ("app", "magicphotobooth")];
        let service_info = ServiceInfo::new(
            MDNS_SERVICE_TYPE,
            MDNS_INSTANCE_NAME,
            MDNS_HOST_FQDN,
            target_ips,
            self.port,
            &properties[..],
        )
        .map_err(|err| format!("Nie udało się utworzyć wpisu usługi mDNS: {err}"))?;

        let fullname = service_info.get_fullname().to_owned();
        daemon
            .register(service_info)
            .map_err(|err| format!("Nie udało się zarejestrować usługi mDNS: {err}"))?;

        self.registered_fullname = Some(fullname);
        Ok(())
    }

    /// Cleanly restarts the mDNS daemon in pinned (SoftAP) or explicit LAN mode.
    pub fn restart_with_mode(
        &mut self,
        ips: &BTreeSet<Ipv4Addr>,
        pinned_ip: Option<Ipv4Addr>,
    ) -> Result<(), String> {
        let port = self.port;
        self.shutdown();
        let fresh = Self::start_with_mode(port, ips, pinned_ip)?;
        *self = fresh;
        Ok(())
    }

    /// Cleanly restarts the mDNS daemon in unpinned LAN mode.
    #[allow(dead_code)]
    pub fn restart_with_ips(&mut self, ips: &BTreeSet<Ipv4Addr>) -> Result<(), String> {
        self.restart_with_mode(ips, None)
    }

    /// Unregisters the service (sending mDNS goodbye packets) and shuts down the background daemon thread.
    pub fn shutdown(&mut self) {
        if let Some(daemon) = self.daemon.take() {
            if let Some(fullname) = self.registered_fullname.take()
                && let Ok(rx) = daemon.unregister(&fullname)
            {
                let _ = rx.recv_timeout(UNREGISTER_TIMEOUT);
            }
            if let Ok(rx) = daemon.shutdown() {
                let _ = rx.recv_timeout(SHUTDOWN_TIMEOUT);
            }
        }
    }
}

impl Drop for MdnsAdvertiser {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pinned_softap_mode_advertises_exclusively_softap_ipv4() {
        let lan_ip = Ipv4Addr::new(192, 168, 1, 42);
        let softap_ip = Ipv4Addr::new(192, 168, 137, 1);
        let mut ips = BTreeSet::new();
        ips.insert(lan_ip);
        ips.insert(softap_ip);

        let advertised = resolve_advertised_ips(&ips, Some(softap_ip));
        assert_eq!(advertised, vec![IpAddr::V4(softap_ip)]);
    }

    #[test]
    fn unpinned_lan_mode_filters_non_routable_ipv4s() {
        let lan_a = Ipv4Addr::new(192, 168, 1, 42);
        let lan_b = Ipv4Addr::new(10, 0, 0, 15);
        let mut ips = BTreeSet::new();
        ips.insert(Ipv4Addr::LOCALHOST);
        ips.insert(Ipv4Addr::UNSPECIFIED);
        ips.insert(Ipv4Addr::new(169, 254, 12, 34));
        ips.insert(Ipv4Addr::new(224, 0, 0, 251));
        ips.insert(Ipv4Addr::BROADCAST);
        ips.insert(lan_a);
        ips.insert(lan_b);

        let advertised = resolve_advertised_ips(&ips, None);
        assert_eq!(advertised, vec![IpAddr::V4(lan_b), IpAddr::V4(lan_a)]);
    }
}
