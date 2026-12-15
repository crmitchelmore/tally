import Foundation
import AuthenticationServices

public enum KeyringError: Error {
    case invalid, verification, limited, unavailable
}

extension Data {
    var webSafe: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    init?(challenge: String) {
        guard challenge.count == 43, let bytes = Data(base64Encoded: challenge
            .replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/") + "="),
              bytes.count == 32, bytes.webSafe == challenge else { return nil }
        self = bytes
    }
}

/// One fresh authorization from the app's backend. Only the backend can
/// redeem the code. Never persist the request or its email binding.
struct KeyringRequest: Sendable {
    static let issuer = "https://auth.mitchelmore.uk"
    let authorization: URL
    let callback: URL
    let state: String
    let scope: String

    private static func parameters(_ url: URL, endpoint: String) throws -> [String: String] {
        guard url.absoluteString.hasPrefix(endpoint + "?"), url.fragment == nil,
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.user == nil, parts.password == nil, let query = parts.queryItems else { throw KeyringError.invalid }
        var fields: [String: String] = [:]
        for field in query {
            guard let value = field.value, !value.isEmpty, fields[field.name] == nil else { throw KeyringError.invalid }
            fields[field.name] = value
        }
        return fields
    }

    init(authorization: URL, callback: URL) throws {
        let p = try Self.parameters(authorization, endpoint: Self.issuer + "/api/auth/oauth2/authorize")
        guard callback.scheme == "https", callback.user == nil, callback.password == nil,
              callback.query == nil, callback.fragment == nil,
              p.count == 10, p["redirect_uri"] == callback.absoluteString,
              let client = p["client_id"], client.hasPrefix("clt_"), client.count == 20,
              p["response_type"] == "code", p["code_challenge_method"] == "S256",
              p["code_challenge"]?.count == 43, p["nonce"]?.count == 43,
              p["prompt"] == "login", p["max_age"] == "0",
              let state = p["state"], state.count == 43, let scope = p["scope"]?.replacingOccurrences(of: "+", with: " "),
              ["openid email", "openid email offline_access", "openid email profile offline_access"].contains(scope)
        else { throw KeyringError.invalid }
        self.authorization = authorization
        self.callback = callback
        self.state = state
        self.scope = scope
    }

    func validate(_ url: URL) throws -> URL {
        let p = try Self.parameters(url, endpoint: callback.absoluteString)
        guard p.count == 3, p["state"] == state, p["iss"] == Self.issuer, p["code"] != nil else {
            throw KeyringError.invalid
        }
        return url
    }

    struct Challenge: Decodable {
        struct Options: Decodable {
            let challenge: String
            let rpId: String
            let userVerification: String
        }
        let id: String
        let options: Options
        func bytes(for domain: String) throws -> Data {
            guard options.rpId == domain, options.userVerification == "required",
                  let bytes = Data(challenge: options.challenge) else { throw KeyringError.invalid }
            return bytes
        }
    }

    private struct Proof: Encodable {
        struct Response: Encodable {
            let authenticatorData, clientDataJSON, signature, userHandle: String
        }
        let type = "public-key"
        let clientExtensionResults: [String: String] = [:]
        let id, rawId: String
        let response: Response
    }
    private struct Body: Encodable {
        let authorization: URL
        let action: String
        var email: String?
        var code: String?
        var binding: String?
        var id: String?
        var response: Proof?
        var accept: Bool?
    }
    private struct Result: Decodable { let callback: URL }
    private struct Mail: Decodable { let binding: String }
    private func post<T: Decodable & Sendable>(_ body: Body) async throws -> T {
        var req = URLRequest(url: URL(string: Self.issuer + "/api/native")!)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(body)
        return try await KeyringTransport.send(req)
    }
    func send(email: String) async throws -> String {
        let mail: Mail = try await post(Body(authorization: authorization, action: "send", email: email))
        guard mail.binding.count == 43 else { throw KeyringError.invalid }
        return mail.binding
    }
    func verify(email: String, binding: String, code: String) async throws -> URL {
        let result: Result = try await post(Body(authorization: authorization, action: "verify",
            email: email, code: code, binding: binding, accept: true))
        return try validate(result.callback)
    }
    func options() async throws -> Challenge {
        try await post(Body(authorization: authorization, action: "passkey-options"))
    }
    @MainActor func verify(_ credential: ASAuthorizationPlatformPublicKeyCredentialAssertion, id: String) async throws -> URL {
        let proof = Proof(id: credential.credentialID.webSafe, rawId: credential.credentialID.webSafe,
            response: .init(authenticatorData: credential.rawAuthenticatorData.webSafe,
                            clientDataJSON: credential.rawClientDataJSON.webSafe, signature: credential.signature.webSafe,
                            userHandle: credential.userID.webSafe))
        let result: Result = try await post(Body(authorization: authorization, action: "passkey",
                                               id: id, response: proof, accept: true))
        return try validate(result.callback)
    }
}

/// Dedicated, cookie-free transport. Redirects must never carry an assertion,
/// a device ticket or an original account proof to another origin.
public enum KeyringTransport {
    private final class Stop: NSObject, URLSessionTaskDelegate, Sendable {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieStorage = nil
        c.httpShouldSetCookies = false
        c.urlCredentialStorage = nil
        c.urlCache = nil
        c.timeoutIntervalForRequest = 15
        return URLSession(configuration: c, delegate: Stop(), delegateQueue: nil)
    }()

    public static func send<T: Decodable & Sendable>(_ request: URLRequest) async throws -> T {
        guard request.url?.scheme == "https" else { throw KeyringError.invalid }
        let (data, response) = try await session.data(for: request)
        try Task.checkCancellation()
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200: return try JSONDecoder().decode(T.self, from: data)
        case 400: throw KeyringError.verification
        case 428, 429: throw KeyringError.limited
        default: throw KeyringError.unavailable
        }
    }
}
