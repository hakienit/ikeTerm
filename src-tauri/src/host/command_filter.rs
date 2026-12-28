//! The filter `bwrap` puts on a fenced check on Linux: which sockets the check can make (unix, IPv4, IPv6 and netlink), and no `io_uring`
//! and no kernel keys. The numbers are Linux's, written out, so that this builds and is tested on every system.

/// Load the 32-bit word at an offset: the call's number, the processor, the low half of the first argument.
const LOAD: u16 = 0x20;
const NUMBER: u32 = 0;
const PROCESSOR: u32 = 4;
/// The kernel takes a socket's family as 32 bits: the high half says nothing.
const FIRST: u32 = 16;
/// Jump if equal, and jump if a bit is set.
const EQUAL: u16 = 0x15;
const BIT: u16 = 0x45;
const ANSWER: u16 = 0x06;

const ALLOW: u32 = 0x7fff_0000;
const END: u32 = 0x8000_0000;
const ERROR: u32 = 0x0005_0000;
const ENOSYS: u32 = 38;
const EAFNOSUPPORT: u32 = 97;

/// A number with this bit is of the other call table of an `x86_64` kernel.
const OTHER_TABLE: u32 = 0x4000_0000;
const IO_URING: [u32; 3] = [425, 426, 427];
/// Unix, IPv4, IPv6 and netlink.
const FAMILIES: [u32; 4] = [1, 2, 10, 16];

/// What differs from processor to processor.
struct Numbers {
    processor: u32,
    /// `socket`, `socketpair`.
    sockets: [u32; 2],
    /// `add_key`, `request_key`, `keyctl`.
    keys: [u32; 3],
}

fn numbers(arch: &str) -> Option<Numbers> {
    match arch {
        "x86_64" => Some(Numbers { processor: 0xC000_003E, sockets: [41, 53], keys: [248, 249, 250] }),
        "aarch64" => Some(Numbers { processor: 0xC000_00B7, sockets: [198, 199], keys: [217, 218, 219] }),
        _ => None,
    }
}

/// The filter `bwrap` puts on what it starts, for a processor as `std::env::consts::ARCH` names it. None: no filter is known for it.
pub(super) fn filter(arch: &str) -> Option<Vec<u8>> {
    let Numbers { processor, sockets, keys } = numbers(arch)?;
    let mut bytes = vec![];
    // a jump counts from the next instruction
    let mut put = |code: u16, yes: usize, no: usize, value: u32| {
        bytes.extend(code.to_ne_bytes());
        bytes.extend([yes as u8, no as u8]);
        bytes.extend(value.to_ne_bytes());
    };
    put(LOAD, 0, 0, PROCESSOR);
    put(EQUAL, 1, 0, processor);
    put(ANSWER, 0, 0, END);
    put(LOAD, 0, 0, NUMBER);
    // the calls that are not there: what follows them is the two socket calls, "allow", then their answer
    let absent: Vec<(u16, u32)> = std::iter::once((BIT, OTHER_TABLE)).chain(IO_URING.into_iter().chain(keys).map(|n| (EQUAL, n))).collect();
    for (at, (code, value)) in absent.iter().enumerate() {
        put(*code, absent.len() - 1 - at + sockets.len() + 1, 0, *value);
    }
    for (at, number) in sockets.iter().enumerate() {
        put(EQUAL, sockets.len() - 1 - at + 2, 0, *number);
    }
    put(ANSWER, 0, 0, ALLOW);
    put(ANSWER, 0, 0, ERROR + ENOSYS);
    put(LOAD, 0, 0, FIRST);
    for (at, family) in FAMILIES.iter().enumerate() {
        put(EQUAL, FAMILIES.len() - 1 - at + 1, 0, *family);
    }
    put(ANSWER, 0, 0, ERROR + EAFNOSUPPORT);
    put(ANSWER, 0, 0, ALLOW);
    Some(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the kernel would answer: the four codes of the filter and no other, the three words it loads and no other. An answer must
    /// come: a jump past the end or no answer at all fails.
    fn answer(program: &[u8], number: u32, processor: u32, first: u64) -> u32 {
        assert_eq!(program.len() % 8, 0);
        let lines: Vec<(u16, u8, u8, u32)> = program.chunks(8).map(|c| (u16::from_ne_bytes([c[0], c[1]]), c[2], c[3], u32::from_ne_bytes([c[4], c[5], c[6], c[7]]))).collect();
        let (mut at, mut word) = (0, 0);
        loop {
            let (code, yes, no, value) = *lines.get(at).unwrap_or_else(|| panic!("no answer: instruction {at} of {}", lines.len()));
            at += 1;
            let taken = match code {
                LOAD => {
                    word = match value {
                        0 => number,
                        4 => processor,
                        16 => first as u32,
                        other => panic!("a load at {other}"),
                    };
                    continue;
                }
                EQUAL => word == value,
                BIT => word & value != 0,
                ANSWER => return value,
                other => panic!("code {other:#x}"),
            };
            at += usize::from(if taken { yes } else { no });
        }
    }

    #[test]
    fn the_filter_answers_by_processor_call_and_family() {
        const HIGH: u64 = 1 << 40;
        let (allow, absent, no_family, end) = (0x7fff_0000, 0x0005_0000 + 38, 0x0005_0000 + 97, 0x8000_0000);
        for (arch, processor, other, sockets, keys, read, execve) in
            [("x86_64", 0xC000_003E, 0xC000_00B7, [41, 53], [248, 249, 250], 0, 59), ("aarch64", 0xC000_00B7, 0xC000_003E, [198, 199], [217, 218, 219], 63, 221)]
        {
            let program = filter(arch).unwrap();
            let ask = |number, first| answer(&program, number, processor, first);
            for call in sockets {
                for family in [1, 2, 10, 16] {
                    assert_eq!((ask(call, family), ask(call, family | HIGH)), (allow, allow), "{arch} {call} {family}");
                }
                for family in [0, 3, 17, 38, 0xffff_ffff, 38 | HIGH] {
                    assert_eq!(ask(call, family), no_family, "{arch} {call} {family:#x}");
                }
            }
            for number in [425, 426, 427].into_iter().chain(keys).chain([0x4000_0000, 0x4000_0000 | sockets[0], 0x4000_0000 | sockets[1]]) {
                assert_eq!(ask(number, 1), absent, "{arch} {number:#x}");
            }
            for number in [read, execve] {
                assert_eq!(ask(number, 38), allow, "{arch} {number}");
            }
            // the other processor, and the 32-bit ones
            for wrong in [other, 0x4000_0003, 0x4000_0028] {
                for number in [read, sockets[0], 425, 0x4000_0000] {
                    assert_eq!(answer(&program, number, wrong, 1), end, "{arch} {wrong:#x} {number}");
                }
            }
        }
        assert_eq!(filter("riscv64"), None);
        assert_eq!(filter("x86"), None);
    }

    /// The numbers written here are the ones of the machine this runs on.
    #[cfg(target_os = "linux")]
    #[test]
    fn the_filter_numbers_are_those_of_this_machine() {
        let Some(n) = numbers(std::env::consts::ARCH) else { return };
        assert_eq!(n.sockets.map(i64::from), [libc::SYS_socket, libc::SYS_socketpair].map(i64::from));
        assert_eq!(n.keys.map(i64::from), [libc::SYS_add_key, libc::SYS_request_key, libc::SYS_keyctl].map(i64::from));
        assert_eq!(IO_URING.map(i64::from), [libc::SYS_io_uring_setup, libc::SYS_io_uring_enter, libc::SYS_io_uring_register].map(i64::from));
        assert_eq!(FAMILIES.map(i64::from), [libc::AF_UNIX, libc::AF_INET, libc::AF_INET6, libc::AF_NETLINK].map(i64::from));
        assert_eq!([ENOSYS, EAFNOSUPPORT].map(i64::from), [libc::ENOSYS, libc::EAFNOSUPPORT].map(i64::from));
    }
}
