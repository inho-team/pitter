import CryptoKit
import ExpoModulesCore
import Foundation

public final class DeviceStorageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DeviceStorage")

    Function("seal") { (scope: String, label: String, bytes: Data) throws -> Data in
      let key = SymmetricKey(data: SHA256.hash(data: Data(scope.utf8)))
      let box = try AES.GCM.seal(bytes, using: key, authenticating: Data(label.utf8))
      guard let data = box.combined else { throw CocoaError(.fileWriteUnknown) }
      return data
    }

    Function("unseal") { (scope: String, label: String, bytes: Data) throws -> Data in
      let key = SymmetricKey(data: SHA256.hash(data: Data(scope.utf8)))
      return try AES.GCM.open(AES.GCM.SealedBox(combined: bytes), using: key, authenticating: Data(label.utf8))
    }

    Function("writeOutbox") { (bytes: Data) in
      let url = try self.documents().appendingPathComponent("outbox/index")
      try bytes.write(to: url, options: [.atomic, .completeFileProtection])
    }

    Function("readPrefs") { () throws -> String? in
      let url = try self.documents().appendingPathComponent("prefs.json")
      do {
        return try String(contentsOf: url, encoding: .utf8)
      } catch CocoaError.fileReadNoSuchFile {
        return nil
      }
    }

    Function("write") { (name: String, text: String) in
      guard name.range(of: #"\A(prefs\.json(\.damaged)?|drafts\.json|edits/[a-f0-9]+-[0-9]+\.json)\z"#,
                       options: .regularExpression) != nil else {
        throw CocoaError(.fileWriteInvalidFileName)
      }
      let url = try self.documents().appendingPathComponent(name)
      // Foundation writes a temporary file and renames it over the destination.
      try Data(text.utf8).write(to: url, options: .atomic)
    }
  }

  private func documents() throws -> URL {
    guard let directory = appContext?.config.documentDirectory else {
      throw CocoaError(.fileReadUnknown)
    }
    return directory
  }
}
