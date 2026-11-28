// Synthetic local replay driver for SwiftNemotronOCR. Keep the models resident across images.
import Foundation
#if canImport(NemotronOCR)
import NemotronOCR
#endif

@main
struct CoreMLOcrReplay {
    static func main() throws {
        guard CommandLine.arguments.count == 3,
              let variant = OCRVariant(rawValue: CommandLine.arguments[2]) else {
            throw OCRError.argumentError("Expected a model directory and v2_english or v2_multilingual")
        }
        let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let config = try OCRConfiguration.load(repoRoot: root, variant: variant)
        let pipeline = try NemotronOCRPipeline(configuration: config, computeUnits: .all)
        try pipeline.warmup()
        print("ready")
        fflush(stdout)
        while let path = readLine() {
            let text = try autoreleasepool {
                try pipeline.recognize(imageAt: URL(fileURLWithPath: path), level: .sentence)
                    .map(\.text).joined(separator: "\n")
            }
            print(String(decoding: try JSONEncoder().encode(text), as: UTF8.self))
            fflush(stdout)
        }
    }
}
