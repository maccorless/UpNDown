//! What this process has used so far: (instructions, cycles), from the system. Instructions do not depend on what else the machine does.
extern "C" { fn proc_pid_rusage(pid: i32, flavor: i32, buf: *mut u64) -> i32; fn getpid() -> i32; fn clock() -> u64; }
pub fn used() -> (u64, u64) { let mut b = [0u64; 64]; unsafe { proc_pid_rusage(getpid(), 4, b.as_mut_ptr()); } (b[31], b[32]) }
pub fn cpu() -> f64 { unsafe { clock() as f64 / 1e6 } }
