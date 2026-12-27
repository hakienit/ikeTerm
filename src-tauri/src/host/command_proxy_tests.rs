//! The address rule, and the proxy against a server of this machine. The address a name leads to here is one of the internet, and the
//! dialer alone takes the connection to the local server: the rule is never passed by.

use super::public;

#[test]
fn only_an_address_of_the_internet_is_dialed() {
    let on = ["1.1.1.1", "93.184.215.14", "100.63.255.255", "100.128.0.1", "172.15.0.1", "172.32.0.1", "223.255.255.254", "2606:2800::1", "2001:4860::8888", "::ffff:93.184.215.14", "64:ff9b::5db8:d70e"];
    for ip in on {
        assert!(public(ip.parse().unwrap()), "{ip}");
    }
    let off = [
        "0.0.0.0", "0.1.2.3", "10.1.2.3", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.8.8.8", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.0.1", "224.0.0.1", "240.0.0.1", "255.255.255.255",
        "::", "::1", "::7f00:1", "fc00::1", "fd12::1", "fe80::1", "fec0::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "64:ff9b::7f00:1", "64:ff9b:1::5db8:d70e", "2002:5db8:d70e::1", "2001:0:4136::1", "5f00::1",
    ];
    for ip in off {
        assert!(!public(ip.parse().unwrap()), "{ip}");
    }
}

#[cfg(unix)]
mod server {
    use super::super::server::{env, on_a_port, Limits, Out, Proxy, LIMITS};
    use super::super::Way;
    use std::io::{Read, Write};
    use std::net::{IpAddr, Ipv6Addr, SocketAddr, TcpListener, TcpStream};
    use std::os::unix::net::UnixStream;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    const THERE: &str = "93.184.215.14";

    /// A server of this machine that sends back what it gets, or only takes it; what it got is kept.
    fn server(echo: bool) -> (SocketAddr, Arc<Mutex<Vec<u8>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let (at, got) = (listener.local_addr().unwrap(), Arc::new(Mutex::new(vec![])));
        let kept = got.clone();
        std::thread::spawn(move || {
            for mut s in listener.incoming().flatten() {
                let kept = kept.clone();
                std::thread::spawn(move || {
                    let mut chunk = [0u8; 4096];
                    while let Ok(n @ 1..) = s.read(&mut chunk) {
                        kept.lock().unwrap().extend_from_slice(&chunk[..n]);
                        if echo && s.write_all(&chunk[..n]).is_err() {
                            break;
                        }
                    }
                });
            }
        });
        (at, got)
    }

    struct Asked {
        looked: Arc<Mutex<Vec<String>>>,
        dialed: Arc<Mutex<Vec<SocketAddr>>>,
    }

    /// Every name leads to `leads`; a dial goes to `to`.
    fn out(leads: &[&str], to: SocketAddr) -> (Out, Asked) {
        let asked = Asked { looked: Arc::default(), dialed: Arc::default() };
        let (looked, dialed) = (asked.looked.clone(), asked.dialed.clone());
        let leads: Vec<IpAddr> = leads.iter().map(|ip| ip.parse().unwrap()).collect();
        let out = Out {
            resolve: Box::new(move |name| {
                looked.lock().unwrap().push(name.to_owned());
                Ok(leads.clone())
            }),
            dial: Box::new(move |at, within| {
                dialed.lock().unwrap().push(at);
                TcpStream::connect_timeout(&to, within)
            }),
        };
        (out, asked)
    }

    fn proxy(domains: &[&str], limits: Limits, out: Out) -> (Proxy, u16) {
        let domains: Vec<String> = domains.iter().map(|d| d.to_string()).collect();
        let proxy = Proxy::with(&domains, None, &[], limits, out).unwrap();
        let Way::Port(port) = *proxy.way() else { panic!("a port") };
        (proxy, port)
    }

    /// Reads the head of an answer; empty when the connection is closed without one.
    fn status(s: &mut impl Read) -> String {
        let mut head = vec![];
        let mut byte = [0u8];
        while !head.ends_with(b"\r\n\r\n") && s.read_exact(&mut byte).is_ok() {
            head.push(byte[0]);
        }
        String::from_utf8_lossy(&head).lines().next().unwrap_or("").to_owned()
    }

    fn client(port: u16) -> TcpStream {
        let s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        s
    }

    fn ask(port: u16, request: &str) -> (TcpStream, String) {
        let mut s = client(port);
        s.write_all(request.as_bytes()).unwrap();
        let said = status(&mut s);
        (s, said)
    }

    fn connect(port: u16, host: &str) -> (TcpStream, String) {
        ask(port, &format!("CONNECT {host}:443 HTTP/1.1\r\nHost: {host}:443\r\n\r\n"))
    }

    fn echoed(s: &mut TcpStream, text: &[u8]) -> bool {
        let mut back = vec![0; text.len()];
        s.write_all(text).is_ok() && s.read_exact(&mut back).is_ok() && back == text
    }

    /// Whether the other side ends the connection, not only stays silent.
    fn ended(s: &mut TcpStream) -> bool {
        let mut rest = vec![];
        let start = Instant::now();
        let _ = s.read_to_end(&mut rest);
        start.elapsed() < Duration::from_secs(10)
    }

    #[test]
    fn a_listed_domain_on_443_is_reached_at_the_address_that_was_judged() {
        let (at, got) = server(true);
        let (out, asked) = out(&[THERE], at);
        let (_proxy, port) = proxy(&["Registry.npmjs.org", "*.example.com"], LIMITS, out);
        // what comes with the request belongs to the tunnel
        let (mut s, said) = ask(port, "CONNECT REGISTRY.npmjs.org.:443 HTTP/1.1\r\n\r\nearly");
        assert_eq!(said, "HTTP/1.1 200 Connection established");
        let mut back = [0u8; 5];
        s.read_exact(&mut back).unwrap();
        assert!(&back == b"early" && echoed(&mut s, b"ping"));
        assert_eq!(*got.lock().unwrap(), b"earlyping");
        assert_eq!(*asked.looked.lock().unwrap(), ["registry.npmjs.org"], "one lookup");
        assert_eq!(*asked.dialed.lock().unwrap(), [SocketAddr::new(THERE.parse().unwrap(), 443)]);
        assert!(connect(port, "a.b.example.com").1.contains("200"));
    }

    #[test]
    fn any_other_request_is_refused_before_a_name_is_looked_up() {
        let (at, got) = server(true);
        let (out, asked) = out(&[THERE], at);
        // a list that holds what looks like an address is still no way to one
        let (_proxy, port) = proxy(&["a.example.org", "*.example.com", "127.0.0.1", "127.1", "0x7f.0.0.1"], LIMITS, out);
        for request in [
            "GET https://a.example.org/ HTTP/1.1",
            "connect a.example.org:443 HTTP/1.1",
            "CONNECT a.example.org:80 HTTP/1.1",
            "CONNECT a.example.org:8443 HTTP/1.1",
            "CONNECT a.example.org HTTP/1.1",
            "CONNECT a.example.org:443 HTTP/1.1 more",
            "CONNECT b.example.org:443 HTTP/1.1",
            "CONNECT example.com:443 HTTP/1.1",
            "CONNECT badexample.com:443 HTTP/1.1",
            "CONNECT a.example.org@b.example.org:443 HTTP/1.1",
            "CONNECT .example.com:443 HTTP/1.1",
            "CONNECT 127.0.0.1:443 HTTP/1.1",
            "CONNECT 127.1:443 HTTP/1.1",
            "CONNECT 0x7f.0.0.1:443 HTTP/1.1",
            "CONNECT [::1]:443 HTTP/1.1",
        ] {
            let (mut s, said) = ask(port, &format!("{request}\r\n\r\n"));
            assert!(said.starts_with("HTTP/1.1 403"), "{request}: {said}");
            assert!(ended(&mut s), "{request}");
        }
        assert!(asked.looked.lock().unwrap().is_empty() && asked.dialed.lock().unwrap().is_empty() && got.lock().unwrap().is_empty());
    }

    #[test]
    fn of_the_addresses_a_name_leads_to_only_one_of_the_internet_is_dialed() {
        let (at, got) = server(true);
        let (none, asked) = out(&["127.0.0.1", "10.0.0.1", "::1"], at);
        let (_proxy, port) = proxy(&["a.example.org"], LIMITS, none);
        assert!(connect(port, "a.example.org").1.starts_with("HTTP/1.1 403"));
        assert!(asked.dialed.lock().unwrap().is_empty() && got.lock().unwrap().is_empty());

        let (mixed, asked) = out(&["10.0.0.1", THERE], at);
        let (_proxy, port) = proxy(&["a.example.org"], LIMITS, mixed);
        assert!(connect(port, "a.example.org").1.contains("200"));
        assert_eq!(*asked.dialed.lock().unwrap(), [SocketAddr::new(THERE.parse().unwrap(), 443)]);

        // nothing that answers
        let (mut gone, _) = out(&[THERE], at);
        gone.dial = Box::new(|_, _| Err(std::io::ErrorKind::ConnectionRefused.into()));
        let (_proxy, port) = proxy(&["a.example.org"], LIMITS, gone);
        assert!(connect(port, "a.example.org").1.starts_with("HTTP/1.1 502"));
    }

    #[test]
    fn a_request_is_8_kib_at_most_and_sent_in_time() {
        let (at, _) = server(true);
        let limits = Limits { head_time: Duration::from_millis(500), ..LIMITS };
        let (_proxy, port) = proxy(&["a.example.org"], limits, out(&[THERE], at).0);
        let long = format!("CONNECT a.example.org:443 HTTP/1.1\r\nX: {}\r\n\r\n", "x".repeat(8 << 10));
        let (mut s, said) = ask(port, &long);
        assert!(said.is_empty() && ended(&mut s), "{said}");
        let fits = format!("CONNECT a.example.org:443 HTTP/1.1\r\nX: {}\r\n\r\n", "x".repeat(8000));
        assert!(ask(port, &fits).1.contains("200"));
        let (mut s, said) = ask(port, "CONNECT a.example.org:443 HTTP/1.1\r\n");
        assert!(said.is_empty() && ended(&mut s), "{said}");
    }

    #[test]
    fn a_connection_too_many_is_closed_and_a_place_is_free_again_after_one_ends() {
        let (at, _) = server(true);
        let limits = Limits { connections: 2, ..LIMITS };
        let (_proxy, port) = proxy(&["a.example.org"], limits, out(&[THERE], at).0);
        let (first, _) = connect(port, "a.example.org");
        let (mut second, said) = connect(port, "a.example.org");
        assert!(said.contains("200"));
        let (mut third, said) = connect(port, "a.example.org");
        assert!(said.is_empty() && ended(&mut third), "{said}");
        assert!(echoed(&mut second, b"still"));
        drop(first);
        let until = Instant::now() + Duration::from_secs(20);
        loop {
            let mut s = client(port);
            let _ = s.write_all(b"CONNECT a.example.org:443 HTTP/1.1\r\n\r\n");
            if status(&mut s).contains("200") {
                break;
            }
            assert!(Instant::now() < until, "no place came free");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn a_tunnel_without_data_ends_and_data_one_way_keeps_it() {
        let (at, got) = server(false);
        let limits = Limits { idle: Duration::from_secs(2), ..LIMITS };
        let (_proxy, port) = proxy(&["a.example.org"], limits, out(&[THERE], at).0);
        let (mut s, _) = connect(port, "a.example.org");
        // nothing comes back for longer than the idle time, and no pause between two writes is near it
        for _ in 0..15 {
            s.write_all(b"a").unwrap();
            std::thread::sleep(Duration::from_millis(200));
        }
        let until = Instant::now() + Duration::from_secs(20);
        while got.lock().unwrap().len() < 15 {
            assert!(Instant::now() < until, "{} of 15 arrived", got.lock().unwrap().len());
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(ended(&mut s));
    }

    #[test]
    fn a_check_carries_so_much_both_ways_together_and_no_more() {
        let (at, _) = server(true);
        let limits = Limits { bytes: 10, ..LIMITS };
        let (_proxy, port) = proxy(&["a.example.org"], limits, out(&[THERE], at).0);
        let (mut s, _) = connect(port, "a.example.org");
        assert!(echoed(&mut s, b"1234"), "8 of 10");
        assert!(!echoed(&mut s, b"56"), "6 out are 10, and nothing of them comes back");
        assert!(ended(&mut s));
        assert!(connect(port, "a.example.org").1.starts_with("HTTP/1.1 403"), "none more");
    }

    #[test]
    fn a_dropped_proxy_cuts_its_tunnels_and_takes_no_more() {
        let (at, _) = server(true);
        let (proxy, port) = proxy(&["dropped.example.org"], LIMITS, out(&[THERE], at).0);
        let (mut s, _) = connect(port, "dropped.example.org");
        assert!(echoed(&mut s, b"ping"));
        drop(proxy);
        assert!(ended(&mut s));
        // no tunnel is given any more. Another test may have the port by now, so a connection alone says nothing
        if let Ok(mut late) = TcpStream::connect(("127.0.0.1", port)) {
            late.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let _ = late.write_all(b"CONNECT dropped.example.org:443 HTTP/1.1\r\n\r\n");
            assert!(!status(&mut late).contains("200"), "the dropped proxy served");
        }
    }

    #[test]
    fn only_a_machine_with_no_other_loopback_goes_on_without_it() {
        let failing = |error: fn() -> std::io::Error| on_a_port(&[], move |_| Err(error()));
        assert!(failing(|| std::io::ErrorKind::PermissionDenied.into()).is_err());
        assert!(matches!(failing(|| std::io::ErrorKind::AddrNotAvailable.into()), Ok((_, None, _))));
        assert!(matches!(failing(|| std::io::Error::from_raw_os_error(libc::EAFNOSUPPORT)), Ok((_, None, _))));
    }

    #[test]
    fn an_address_that_answers_nothing_leaves_time_for_the_next() {
        let given = Arc::new(Mutex::new(vec![]));
        let asked = given.clone();
        let out = Out {
            resolve: Box::new(|_| Ok(vec![THERE.parse().unwrap(), "93.184.215.15".parse().unwrap()])),
            dial: Box::new(move |_, within| {
                asked.lock().unwrap().push(within);
                Err(std::io::ErrorKind::TimedOut.into())
            }),
        };
        let (_proxy, port) = proxy(&["a.example.org"], LIMITS, out);
        assert!(connect(port, "a.example.org").1.starts_with("HTTP/1.1 502"));
        let given = given.lock().unwrap();
        assert!(given.len() == 2 && given[0] <= LIMITS.connect / 2 && given[1] > LIMITS.connect / 2, "{given:?}");
    }

    #[test]
    fn a_name_still_looked_up_when_the_proxy_is_dropped_is_not_dialed() {
        let (at, _) = server(true);
        let (mut out, asked) = out(&[THERE], at);
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let (looking, looked) = std::sync::mpsc::channel();
        let wait = Mutex::new(wait);
        out.resolve = Box::new(move |_| {
            looking.send(()).unwrap();
            let _ = wait.lock().unwrap().recv();
            Ok(vec![THERE.parse().unwrap()])
        });
        let (proxy, port) = proxy(&["a.example.org"], LIMITS, out);
        let mut s = client(port);
        s.write_all(b"CONNECT a.example.org:443 HTTP/1.1\r\n\r\n").unwrap();
        looked.recv_timeout(Duration::from_secs(20)).unwrap();
        drop(proxy);
        go.send(()).unwrap();
        // the dialer, which holds this list, goes when the connection's thread has ended
        let until = Instant::now() + Duration::from_secs(20);
        while Arc::strong_count(&asked.dialed) > 1 {
            assert!(Instant::now() < until, "the connection did not end");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(asked.dialed.lock().unwrap().is_empty());
    }

    #[test]
    fn the_port_is_none_of_the_typed_ones_and_the_other_loopback_is_held() {
        let (at, _) = server(true);
        let (_proxy, port) = proxy(&[], LIMITS, out(&[THERE], at).0);
        if TcpListener::bind((Ipv6Addr::LOCALHOST, 0)).is_ok() {
            assert!(TcpListener::bind((Ipv6Addr::LOCALHOST, port)).is_err(), "nothing else serves this port");
        }
        let all: Vec<u16> = (1024..=u16::MAX).collect();
        let why = Proxy::with(&[], None, &all, LIMITS, out(&[THERE], at).0).err().unwrap();
        assert!(why.contains("proxy"), "{why}");
    }

    #[test]
    fn a_socket_in_the_checks_folder_takes_the_same_requests() {
        let tmp = std::env::temp_dir().join(format!("iketerm-proxy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let (at, _) = server(true);
        let socket = tmp.join("proxy.sock");
        let proxy = Proxy::with(&["a.example.org".into()], Some(socket.clone()), &[], LIMITS, out(&[THERE], at).0).unwrap();
        assert_eq!(proxy.way(), &Way::Socket(socket.clone()));
        let mut s = UnixStream::connect(&socket).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        s.write_all(b"CONNECT a.example.org:443 HTTP/1.1\r\n\r\nping").unwrap();
        assert!(status(&mut s).contains("200"));
        let mut back = [0u8; 4];
        s.read_exact(&mut back).unwrap();
        assert_eq!(&back, b"ping");
        drop(proxy);
        assert!(!socket.exists());
        let long = PathBuf::from("/tmp").join("x".repeat(120)).join("proxy.sock");
        let why = Proxy::with(&[], Some(long), &[], LIMITS, out(&[THERE], at).0).err().unwrap();
        assert!(why.contains("too long"), "{why}");
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn the_real_start_takes_this_systems_way_and_the_variables_name_it() {
        let tmp = std::env::temp_dir().join(format!("iketerm-proxy-real-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let proxy = Proxy::start(&["a.example.org".into()], &tmp, &[3000]).unwrap();
        assert_eq!(matches!(proxy.way(), Way::Socket(path) if path.starts_with(&tmp)), cfg!(target_os = "linux"));
        if let Way::Port(port) = proxy.way() {
            // a name off the list, so no lookup leaves the machine
            assert!(connect(*port, "b.example.org").1.starts_with("HTTP/1.1 403"));
        }
        drop(proxy);
        let env = env(4000);
        assert_eq!(env.len(), 8);
        for (name, value) in env {
            let want = if name.eq_ignore_ascii_case("no_proxy") { "localhost,127.0.0.1,::1" } else { "http://127.0.0.1:4000" };
            assert_eq!(value, want, "{name}");
        }
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
