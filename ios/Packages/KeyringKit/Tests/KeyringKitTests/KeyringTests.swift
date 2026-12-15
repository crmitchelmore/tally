import Foundation
import Testing
@testable import KeyringKit

@Test func exactAuthorizationAndReturn() throws {
    let state = String(repeating: "a", count: 43)
    let cb = URL(string: "https://app.example/callback")!
    let start = KeyringRequest.issuer + "/api/auth/oauth2/authorize?client_id=clt_1234567890123456&redirect_uri=https%3A%2F%2Fapp.example%2Fcallback&scope=openid+email+offline_access&response_type=code&prompt=login&max_age=0&code_challenge_method=S256&code_challenge=\(state)&state=\(state)&nonce=\(state)"
    let req = try KeyringRequest(authorization: URL(string: start)!, callback: cb)
    let back = cb.absoluteString + "?iss=https%3A%2F%2Fauth.mitchelmore.uk&state=\(state)&code=once"
    #expect(try req.validate(URL(string: back)!).host == "app.example")
    for url in [back + "#extra", back + "&code=twice", back.replacingOccurrences(of: state, with: "changed"),
                back.replacingOccurrences(of: "app.example", with: "other.example"),
                back.replacingOccurrences(of: "auth.", with: "other.")] {
        #expect(throws: KeyringError.self) { try req.validate(URL(string: url)!) }
    }
    for url in [start + "&scope=openid", start.replacingOccurrences(of: "S256", with: "plain"),
                start.replacingOccurrences(of: "auth.", with: "other."), start.replacingOccurrences(of: "email", with: "admin")] {
        #expect(throws: KeyringError.self) { try KeyringRequest(authorization: URL(string: url)!, callback: cb) }
    }
}

@Test func challengeMustMatchTheApp() throws {
    let bytes = Data(repeating: 250, count: 32)
    let challenge = KeyringRequest.Challenge(id: "test", options: .init(challenge: bytes.webSafe, rpId: "app.example", userVerification: "required"))
    #expect(try challenge.bytes(for: "app.example") == bytes)
    #expect(throws: KeyringError.self) { try challenge.bytes(for: "other.example") }
    #expect(Data(challenge: "wrong") == nil)
}

@Test func codeEntryAcceptsTypingAndFormattedPaste() {
    #expect(EmailDigits.parse("0123 4567") == "01234567")
    #expect(EmailDigits.parse("12-34-56-78") == "12345678")
    #expect(EmailDigits.parse("6") == "6")
    #expect(EmailDigits.parse("０１２３") == "")
    #expect(EmailDigits.parse("123456789") == "12345678")
}
