package main

import "syscall"

// bosAlan: diskte boş yer (bayt); okunamazsa nil.
func bosAlan(klasor string) *int64 {
	var s syscall.Statfs_t
	if syscall.Statfs(klasor, &s) != nil {
		return nil
	}
	n := int64(s.Bavail) * s.Bsize
	return &n
}
