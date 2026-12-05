fn main() {
    std::process::exit(iketerm_lib::host_cli(std::env::args().skip(1).collect()));
}
