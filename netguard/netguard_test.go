package netguard

import (
	"net"
	"testing"
)

func TestRejectPrivateAddr(t *testing.T) {
	blocked := []string{
		"169.254.169.254", // cloud metadata (link-local)
		"127.0.0.1",
		"10.0.0.5",
		"192.168.1.1",
		"172.16.0.1",
		"100.64.0.1", // CGNAT
		"0.0.0.0",
		"::1",
		"::ffff:127.0.0.1",     // IPv4-mapped loopback
		"64:ff9b::a9fe:a9fe",   // NAT64-embedded 169.254.169.254
		"fec0::1",              // site-local
		"2002::1",              // 6to4
		"168.63.129.16",        // a cloud's virtual machine host agent
		"192.0.0.170",          // IETF protocol assignments
		"198.18.0.1",           // benchmarking (RFC 2544)
		"240.0.0.1",            // reserved
		"255.255.255.255",      // limited broadcast
		"::7f00:1",             // IPv4-compatible IPv6 (embeds 127.0.0.1)
		"64:ff9b:1::a9fe:a9fe", // NAT64 local-use embedding 169.254.169.254
		"2001:0:a9fe:a9fe::",   // Teredo
	}
	for _, ip := range blocked {
		if err := RejectPrivateAddr("tcp", net.JoinHostPort(ip, "443"), nil); err == nil {
			t.Errorf("expected %s to be blocked, but it was allowed", ip)
		}
	}

	allowed := []string{
		"8.8.8.8",
		"1.1.1.1",
		"140.82.121.3",
		"100.63.255.255",       // just below CGNAT
		"100.128.0.1",          // just above CGNAT
		"2606:4700:4700::1111", // public DNS resolvers' IPv6 addresses
		"2001:4860:4860::8888",
	}
	for _, ip := range allowed {
		if err := RejectPrivateAddr("tcp", net.JoinHostPort(ip, "443"), nil); err != nil {
			t.Errorf("expected %s to be allowed, got error: %v", ip, err)
		}
	}
}
