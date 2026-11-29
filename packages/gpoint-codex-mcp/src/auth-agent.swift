import Foundation
import Darwin

private let serviceName = "com.gpoint.dialogue-lab.auth-agent"
private let socketPath = ProcessInfo.processInfo.environment["GPOINT_DIALOGUE_AUTH_SOCKET"] ?? (NSHomeDirectory() as NSString).appendingPathComponent("Library/Application Support/GPoint/DialogueLab/auth.sock")
private let allowedClient = ProcessInfo.processInfo.environment["GPOINT_DIALOGUE_MCP_EXECUTABLE"] ?? ""
private let ownerUID = getuid()

struct Request: Decodable { let op: String; let account: String; let value: String? }
struct Reply: Encodable { let ok: Bool; let value: String?; let error: String? }

final class Agent {
    private var values: [String: String] = [:]
    private let lock = NSLock()

    func run() -> Never {
        guard !allowedClient.isEmpty else { fatalError("GPOINT_DIALOGUE_MCP_EXECUTABLE is required") }
        let directory = (socketPath as NSString).deletingLastPathComponent
        do { try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]) }
        catch { fatalError("Cannot create private agent directory") }
        guard chmod(directory, 0o700) == 0 else { fatalError("Cannot protect agent directory") }
        var info = stat()
        guard lstat(directory, &info) == 0, info.st_uid == ownerUID, (info.st_mode & S_IFMT) == S_IFDIR, (info.st_mode & 0o077) == 0 else { fatalError("Agent directory ownership or permissions are unsafe") }
        if lstat(socketPath, &info) == 0 {
            guard info.st_uid == ownerUID, (info.st_mode & S_IFMT) == S_IFSOCK else { fatalError("Refusing to replace an unexpected socket path") }
            _ = unlink(socketPath)
        }
        let server = socket(AF_UNIX, SOCK_STREAM, 0)
        guard server >= 0 else { fatalError("Cannot create agent socket") }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(socketPath.utf8CString)
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { fatalError("Agent socket path is too long") }
        bytes.withUnsafeBytes { source in
            withUnsafeMutableBytes(of: &address) { destination in
                _ = memcpy(destination.baseAddress!.advanced(by: MemoryLayout<UInt8>.size + MemoryLayout<sa_family_t>.size), source.baseAddress!, source.count)
            }
        }
        address.sun_len = UInt8(MemoryLayout<UInt8>.size + MemoryLayout<sa_family_t>.size + bytes.count)
        let bound = withUnsafePointer(to: &address) { ptr in ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(server, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        guard bound == 0 else { fatalError("Cannot bind protected agent socket (errno \(errno))") }
        guard chmod(socketPath, 0o600) == 0 else { fatalError("Cannot protect agent socket (errno \(errno))") }
        guard listen(server, 16) == 0 else { fatalError("Cannot listen on agent socket (errno \(errno))") }
        signal(SIGPIPE, SIG_IGN)
        while true {
            let client = accept(server, nil, nil)
            if client < 0 { if errno == EINTR { continue }; continue }
            DispatchQueue.global(qos: .utility).async { [weak self] in
                guard let self else { close(client); return }
                self.handle(client)
            }
        }
    }

    private func handle(_ fd: Int32) {
        defer { close(fd) }
        var credentials = xucred()
        var credentialsLength = socklen_t(MemoryLayout<xucred>.size)
        var peerPID: pid_t = 0
        var pidLength = socklen_t(MemoryLayout<pid_t>.size)
        let credResult = withUnsafeMutablePointer(to: &credentials) { getsockopt(fd, SOL_LOCAL, LOCAL_PEERCRED, $0, &credentialsLength) }
        let pidResult = withUnsafeMutablePointer(to: &peerPID) { getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, $0, &pidLength) }
        guard credResult == 0, pidResult == 0, credentials.cr_uid == ownerUID, peerPID > 0 else { return }
        var processPath = [CChar](repeating: 0, count: 4096)
        guard proc_pidpath(peerPID, &processPath, UInt32(processPath.count)) > 0, String(cString: processPath) == allowedClient else { return }
        var data = Data(); var byte: UInt8 = 0
        while data.count <= 32_768 {
            let count = read(fd, &byte, 1)
            if count <= 0 { return }
            if byte == 10 { break }
            data.append(byte)
        }
        guard data.count <= 32_768, let request = try? JSONDecoder().decode(Request.self, from: data),
              request.account.range(of: "^[a-zA-Z0-9._-]{1,96}$", options: .regularExpression) != nil else { return }
        lock.lock(); defer { lock.unlock() }
        let reply: Reply
        switch request.op {
        case "get": reply = Reply(ok: true, value: values[request.account], error: nil)
        case "set":
            guard let value = request.value, value.utf8.count <= 16_384 else { reply = Reply(ok: false, value: nil, error: "invalid_value"); break }
            values[request.account] = value; reply = Reply(ok: true, value: nil, error: nil)
        case "delete": values.removeValue(forKey: request.account); reply = Reply(ok: true, value: nil, error: nil)
        case "health": reply = Reply(ok: true, value: "ready", error: nil)
        default: reply = Reply(ok: false, value: nil, error: "unsupported_operation")
        }
        guard let response = try? JSONEncoder().encode(reply) else { return }
        var output = response; output.append(10)
        output.withUnsafeBytes { raw in if let base = raw.baseAddress { _ = write(fd, base, raw.count) } }
    }
}

let agent = Agent()
agent.run()
