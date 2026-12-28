package dev

import (
	"bytes"
	"encoding/binary"
	"errors"

	"golang.org/x/sys/unix"
)

// processEnv is the environment pid started with. The kernel gives it for
// this user's processes, leaving it out for those the system protects.
func processEnv(pid int) (map[string]string, error) {
	b, err := unix.SysctlRaw("kern.procargs2", pid)
	if err != nil {
		return nil, err
	}
	if len(b) < 4 {
		return nil, errors.New("no arguments")
	}
	// The number of arguments, the program's path, NULs up to a word
	// boundary, then the arguments and the environment.
	argc := int(binary.NativeEndian.Uint32(b))
	_, rest, _ := bytes.Cut(b[4:], []byte{0})
	rest = bytes.TrimLeft(rest, "\x00")
	for range argc {
		_, rest, _ = bytes.Cut(rest, []byte{0})
	}
	return parseEnv(rest), nil
}

// processRoot is where this process finds the files pid sees at /.
func processRoot(int) string { return "/" }
