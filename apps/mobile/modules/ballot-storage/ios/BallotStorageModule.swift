import ExpoModulesCore
import Foundation
import Security

public final class BallotStorageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HowULikingBallotStorage")

    AsyncFunction("eraseAccountBallots") { (accountId: String) throws -> Void in
      try LegacyBallotEraser.eraseAccountBallots(accountId: accountId)
    }
  }
}

private enum LegacyBallotEraser {
  private static let namespace = "howuliking.ballot."
  private static let services = ["app", "app:no-auth", "app:auth"]
  private static let uuidPattern = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"

  static func eraseAccountBallots(accountId: String) throws {
    guard isUUID(accountId) else {
      throw storageError("Invalid account UUID")
    }

    for service in services {
      let records = try attributes(for: service)
      for record in records {
        // expo-secure-store stores the UTF-8 key as both kSecAttrAccount and
        // kSecAttrGeneric. Request attributes only; never request ballot data.
        guard let generic = record[kSecAttrGeneric as String] as? Data,
              let key = String(data: generic, encoding: .utf8),
              isOwnedLegacyBallotKey(key, accountId: accountId),
              let account = record[kSecAttrAccount as String],
              (account as? String) == key || (account as? Data) == generic else {
          continue
        }
        try delete(account: account, keyData: generic, service: service)
      }
    }
  }

  private static func attributes(for service: String) throws -> [[String: Any]] {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecMatchLimit as String: kSecMatchLimitAll,
      kSecReturnAttributes as String: kCFBooleanTrue as Any,
    ]

    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    switch status {
    case errSecSuccess:
      guard let records = result as? [[String: Any]] else {
        throw storageError("Could not inspect SecureStore attributes")
      }
      return records
    case errSecItemNotFound:
      return []
    default:
      throw keychainError(status)
    }
  }

  private static func delete(account: Any, keyData: Data, service: String) throws {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrGeneric as String: keyData,
      kSecAttrAccount as String: account,
    ]
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw keychainError(status)
    }
  }

  private static func isOwnedLegacyBallotKey(_ key: String, accountId: String) -> Bool {
    let prefix = "\(namespace)\(accountId)."
    guard key.hasPrefix(prefix) else { return false }
    let roundId = String(key.dropFirst(prefix.count))
    return isUUID(roundId)
  }

  private static func isUUID(_ value: String) -> Bool {
    value.range(of: uuidPattern, options: .regularExpression) != nil
  }

  private static func storageError(_ message: String) -> NSError {
    NSError(domain: "HowULikingBallotStorage", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }

  private static func keychainError(_ status: OSStatus) -> NSError {
    NSError(
      domain: "HowULikingBallotStorage",
      code: Int(status),
      userInfo: [NSLocalizedDescriptionKey: "Could not erase legacy ballots"]
    )
  }
}
