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

/// Local mDNS responder announcing `fotobudka.local.` (`_https._tcp.local.`) over IPv4 LAN/SoftAP interfaces.
pub struct MdnsAdvertiser {
    daemon: Option<ServiceDaemon>,
    port: u16,
    registered_fullname: Option<String>,
}

impl MdnsAdvertiser {
    /// Starts the `mdns-sd` daemon (disabling IPv6 and IPv4 loopback) and registers `fotobudka.local.`.
    pub fn start(port: u16, ips: &BTreeSet<Ipv4Addr>) -> Result<Self, String> {
        let daemon = ServiceDaemon::new()
            .map_err(|err| format!("Nie udało się uruchomić demona mDNS: {err}"))?;

        daemon
            .disable_interface(IfKind::IPv6)
            .map_err(|err| format!("Nie udało się wyłączyć interfejsów IPv6 w mDNS: {err}"))?;
        daemon
            .disable_interface(IfKind::LoopbackV4)
            .map_err(|err| format!("Nie udało się wyłączyć LoopbackV4 w mDNS: {err}"))?;

        let mut advertiser = Self {
            daemon: Some(daemon),
            port,
            registered_fullname: None,
        };
        advertiser.register_ips(ips)?;
        Ok(advertiser)
    }

    /// Registers (or updates) the `_https._tcp.local.` service record for the provided IPv4 addresses with `.enable_addr_auto()`.
    pub fn register_ips(&mut self, ips: &BTreeSet<Ipv4Addr>) -> Result<(), String> {
        let daemon = self
            .daemon
            .as_ref()
            .ok_or_else(|| "Demon mDNS nie jest uruchomiony".to_owned())?;

        let ip_list: Vec<IpAddr> = ips
            .iter()
            .copied()
            .filter(|ip| {
                !ip.is_loopback()
                    && !ip.is_unspecified()
                    && !ip.is_link_local()
                    && !ip.is_multicast()
                    && !ip.is_broadcast()
            })
            .map(IpAddr::V4)
            .collect();

        let properties: [(&str, &str); 2] = [("path", "/"), ("app", "magicphotobooth")];
        let service_info = ServiceInfo::new(
            MDNS_SERVICE_TYPE,
            MDNS_INSTANCE_NAME,
            MDNS_HOST_FQDN,
            ip_list.as_slice(),
            self.port,
            &properties[..],
        )
        .map_err(|err| format!("Nie udało się utworzyć wpisu usługi mDNS: {err}"))?
        .enable_addr_auto();

        let fullname = service_info.get_fullname().to_owned();
        daemon
            .register(service_info)
            .map_err(|err| format!("Nie udało się zarejestrować usługi mDNS: {err}"))?;

        self.registered_fullname = Some(fullname);
        Ok(())
    }

    /// Cleanly restarts the mDNS daemon and re-announces the service on updated network interfaces (e.g. after SoftAP starts).
    pub fn restart_with_ips(&mut self, ips: &BTreeSet<Ipv4Addr>) -> Result<(), String> {
        let port = self.port;
        self.shutdown();
        let fresh = Self::start(port, ips)?;
        *self = fresh;
        Ok(())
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
