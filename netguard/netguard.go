// Package netguard provides SSRF protection for outbound HTTP clients that
// fetch attacker-influenced URLs. Its dialer callback runs after DNS
// resolution and refuses to connect to any non-public address, so a hostname
// that resolves to loopback, RFC1918, cloud-metadata, or other reserved space
// is blocked even when redirects are disabled.
package netguard

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/net/http/httpproxy"
)

// ErrNotPublic marks a dial the guard refused because the address is not public.
var ErrNotPublic = errors.New("non-public address")

// reservedPrefixes are ranges netip's built-in predicates don't cover that
// must never be treated as public: carrier-grade NAT, cloud host agents,
// reserved/benchmarking space, and IPv4-in-IPv6 translation ranges (which
// embed an IPv4 address the built-in IPv6 predicates never inspect).
var reservedPrefixes = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"),    // RFC 6598 CGNAT
	netip.MustParsePrefix("192.0.0.0/24"),     // IETF protocol assignments
	netip.MustParsePrefix("198.18.0.0/15"),    // benchmarking (RFC 2544)
	netip.MustParsePrefix("240.0.0.0/4"),      // reserved + limited broadcast
	netip.MustParsePrefix("168.63.129.16/32"), // a cloud's virtual machine host agent
	netip.MustParsePrefix("::/96"),            // IPv4-compatible IPv6 (deprecated)
	netip.MustParsePrefix("64:ff9b::/96"),     // NAT64 well-known prefix
	netip.MustParsePrefix("64:ff9b:1::/48"),   // NAT64 local-use (RFC 8215)
	netip.MustParsePrefix("2001::/32"),        // Teredo
	netip.MustParsePrefix("2002::/16"),        // 6to4
	netip.MustParsePrefix("fec0::/10"),        // site-local
}

// Control returns a net.Dialer Control callback that runs after DNS resolution
// and applies check to the (Unmap'd) address about to be dialed. Unmap folds
// ::ffff:127.0.0.1 → 127.0.0.1 so the IPv4-mapped form can't slip past check.
func Control(check func(netip.Addr) error) func(_, address string, _ syscall.RawConn) error {
	return func(_, address string, _ syscall.RawConn) error {
		host, _, err := net.SplitHostPort(address)
		if err != nil {
			return err
		}
		ip, err := netip.ParseAddr(host)
		if err != nil {
			return err
		}
		return check(ip.Unmap())
	}
}

// RejectPrivateAddr is a net.Dialer Control callback that refuses connections
// to non-public addresses. It runs after DNS resolution on the address about
// to be dialed, so it blocks hostnames that resolve to private space
// (DNS-rebinding / SSRF).
func RejectPrivateAddr(network, address string, conn syscall.RawConn) error {
	return Control(RequirePublic)(network, address, conn)
}

// RequirePublic is the check RejectPrivateAddr applies to each address.
func RequirePublic(ip netip.Addr) error {
	if !IsPublicAddr(ip) {
		return fmt.Errorf("address %s resolves to a %w", ip, ErrNotPublic)
	}
	return nil
}

// IsPublicAddr reports whether ip is a globally routable public address, i.e.
// not loopback, RFC1918/ULA private, link-local, multicast, unspecified, or any
// of the reserved / host-agent / IPv4-embedding ranges in reservedPrefixes.
// Callers holding a net.IP should pass netip.AddrFrom-converted, Unmap'd values.
func IsPublicAddr(ip netip.Addr) bool {
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified() {
		return false
	}
	for _, prefix := range reservedPrefixes {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

// GuardedTransport refuses to reach a non-public address, directly or through the environment's proxy.
func GuardedTransport() *http.Transport {
	return ProxyGuardedTransport(nil)
}

// GuardedTransportWith is GuardedTransport with check in place of RequirePublic.
func GuardedTransportWith(check func(netip.Addr) error) *http.Transport {
	return ProxyGuardedTransportWith(nil, check)
}

// ProxyGuardedTransport is GuardedTransport resolving with resolver, or the default one when nil.
func ProxyGuardedTransport(resolver *net.Resolver) *http.Transport {
	return ProxyGuardedTransportWith(resolver, RequirePublic)
}

// ProxyGuardedTransportWith is ProxyGuardedTransport with check in place of RequirePublic.
func ProxyGuardedTransportWith(resolver *net.Resolver, check func(netip.Addr) error) *http.Transport {
	return guardedTransport(resolver, check, trustedHosts(nil))
}

// TransportAllowingHosts is GuardedTransport except that hosts may be on a private address, directly
// or through the proxy. Any other host, such as a redirect target, must still be public.
func TransportAllowingHosts(hosts ...string) *http.Transport {
	return guardedTransport(nil, RequirePublic, trustedHosts(hosts))
}

func guardedTransport(resolver *net.Resolver, check func(netip.Addr) error, approved func(host string) bool) *http.Transport {
	guard := newGuard(resolver, check, approved)
	//nolint:forcetypeassert // net/http declares DefaultTransport a *Transport, and the guard needs its defaults
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = guard.Proxy()
	transport.DialContext = guard.DialContext
	return transport
}

// Guard is a guarded transport's proxy func and dialer, for a client that takes them separately.
type Guard struct {
	resolver   *net.Resolver
	check      func(netip.Addr) error
	approved   func(host string) bool
	proxyFor   func(*url.URL) (*url.URL, error)
	proxyAddrs map[string]bool
	proxies    sync.Map
	dial       func(ctx context.Context, network, addr string) (net.Conn, error)
}

// GuardAllowingHosts is the Guard of TransportAllowingHosts(hosts...).
func GuardAllowingHosts(hosts ...string) *Guard {
	return newGuard(nil, RequirePublic, trustedHosts(hosts))
}

func newGuard(resolver *net.Resolver, check func(netip.Addr) error, approved func(host string) bool) *Guard {
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	env := httpproxy.FromEnvironment()
	guard := &Guard{resolver: resolver, check: check, approved: approved, proxyFor: env.ProxyFunc(), proxyAddrs: configuredProxyAddrs(*env)}
	guard.dial = dialer(resolver, check, func(addr string) bool {
		_, proxy := guard.proxies.Load(strings.ToLower(addr))
		return proxy || dialsHost(approved, addr)
	})
	return guard
}

// configuredProxyAddrs asks env for the proxy of a host nothing exempts, so it parses the proxies as the transport will.
func configuredProxyAddrs(env httpproxy.Config) map[string]bool {
	env.NoProxy, env.CGI = "", false
	proxyFor := env.ProxyFunc()
	addrs := map[string]bool{}
	for _, scheme := range []string{"http", "https"} {
		if proxy, err := proxyFor(&url.URL{Scheme: scheme, Host: "proxied.invalid"}); err == nil && proxy != nil {
			addrs[proxyAddr(proxy)] = true
		}
	}
	return addrs
}

// Proxy returns the environment's proxy func, or nil when the environment configures no proxy.
func (g *Guard) Proxy() func(*http.Request) (*url.URL, error) {
	if len(g.proxyAddrs) == 0 {
		return nil
	}
	return g.proxy
}

// proxy checks the host a request asks for, since the dial only sees the proxy, whose exact address it then trusts.
// A request the environment sends directly to a proxy's address, such as localhost's, reaches that same trusted dial.
func (g *Guard) proxy(req *http.Request) (*url.URL, error) {
	proxy, err := g.proxyFor(req.URL)
	if err != nil {
		return nil, err
	}
	if proxy == nil && !g.proxyAddrs[proxyAddr(req.URL)] {
		return nil, nil
	}
	if host := req.URL.Hostname(); !g.approved(host) {
		if err := resolvesAllowed(req.Context(), g.resolver, host, g.check); err != nil {
			return nil, err
		}
	}
	if proxy != nil {
		g.proxies.Store(proxyAddr(proxy), true)
	}
	return proxy, nil
}

// DialContext dials an approved host, or a proxy Proxy returned, without the check.
func (g *Guard) DialContext(ctx context.Context, network, addr string) (net.Conn, error) {
	return g.dial(ctx, network, addr)
}

// resolvesAllowed can't stop a proxy that resolves host again from getting a different answer.
func resolvesAllowed(ctx context.Context, resolver *net.Resolver, host string, check func(netip.Addr) error) error {
	addrs, err := resolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return err
	}
	for _, addr := range addrs {
		if err := check(addr.Unmap()); err != nil {
			return fmt.Errorf("%s: %w", host, err)
		}
	}
	return nil
}

var proxyDefaultPorts = map[string]string{"http": "80", "https": "443", "socks5": "1080", "socks5h": "1080"}

func proxyAddr(proxy *url.URL) string {
	port := proxy.Port()
	if port == "" {
		port = proxyDefaultPorts[proxy.Scheme]
	}
	return strings.ToLower(net.JoinHostPort(proxy.Hostname(), port))
}

func dialer(resolver *net.Resolver, check func(netip.Addr) error, trusted func(addr string) bool) func(ctx context.Context, network, addr string) (net.Conn, error) {
	guarded := &net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second, Control: Control(check), Resolver: resolver}
	open := &net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second, Resolver: resolver}
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		if trusted(addr) {
			return open.DialContext(ctx, network, addr)
		}
		return guarded.DialContext(ctx, network, addr)
	}
}

func dialsHost(approved func(host string) bool, addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	return err == nil && approved(host)
}

func normalizeHost(host string) string {
	return strings.ToLower(strings.TrimSuffix(host, "."))
}

func trustedHosts(hosts []string) func(host string) bool {
	trusted := map[string]bool{}
	for _, host := range hosts {
		if host = normalizeHost(host); host != "" {
			trusted[host] = true
		}
	}
	return func(host string) bool { return trusted[normalizeHost(host)] }
}

// Hostname is the host of a configured URL, or "" when it has none.
func Hostname(rawURL string) string {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	return strings.ToLower(u.Hostname())
}
