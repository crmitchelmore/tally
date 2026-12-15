import Foundation

/// A permanent device workspace. A guest has no server identity or sync queue.
public enum TallyWorkspace: Equatable, Sendable {
    case guest
    case account(String)

    public var keyPrefix: String {
        switch self {
        case .guest: "tally.guest"
        case .account(let id): "tally.account.\(id)"
        }
    }
}
