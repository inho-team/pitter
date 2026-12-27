// Extract one mouth aperture measurement per presentation timestamp, locally on macOS.
import AVFoundation
import Foundation
import Vision

struct Sample: Encodable {
    let time: Double
    let faces: Int
    let opening: Double?
}

func aperture(_ face: VNFaceObservation, _ size: CGSize) -> Double? {
    guard let landmarks = face.landmarks,
          let lip = landmarks.innerLips?.pointsInImage(imageSize: size), lip.count >= 4,
          let left = landmarks.leftEye?.pointsInImage(imageSize: size), !left.isEmpty,
          let right = landmarks.rightEye?.pointsInImage(imageSize: size), !right.isEmpty else { return nil }
    func center(_ points: [CGPoint]) -> CGPoint {
        let n = CGFloat(points.count)
        return CGPoint(x: points.map(\.x).reduce(0,+) / n, y: points.map(\.y).reduce(0,+) / n)
    }
    let a = center(left), b = center(right)
    let distance = hypot(a.x - b.x, a.y - b.y)
    guard distance > 1 else { return nil }
    // Polygon area is independent of in-plane roll. Normalise for head size.
    var twiceArea = 0.0
    for i in lip.indices {
        let p = lip[i], q = lip[(i+1) % lip.count]
        twiceArea += p.x * q.y - p.y * q.x
    }
    return abs(twiceArea) / (2 * distance * distance)
}

enum Failure: Error { case invalidInput, decode }

func measure(_ asset: AVAsset) async throws -> [Sample] {
    guard let track = try await asset.loadTracks(withMediaType: .video).first,
          try await track.load(.preferredTransform) == .identity else { throw Failure.invalidInput }
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ])
    guard reader.canAdd(output) else { throw Failure.decode }
    var rows: [Sample] = []
    func append(_ buffer: CMSampleBuffer) throws {
        try autoreleasepool {
            guard let image = CMSampleBufferGetImageBuffer(buffer) else { throw Failure.decode }
            let size = CGSize(width: CVPixelBufferGetWidth(image), height: CVPixelBufferGetHeight(image))
            let req = VNDetectFaceLandmarksRequest()
            try VNImageRequestHandler(cvPixelBuffer: image, options: [:]).perform([req])
            let faces = req.results ?? []
            let value = faces.count == 1 ? aperture(faces[0], size) : nil
            rows.append(Sample(time: CMSampleBufferGetPresentationTimeStamp(buffer).seconds,
                               faces: faces.count, opening: value))
        }
    }
    if #available(macOS 26.0, *) {
        let provider = reader.outputProvider(for: output)
        try reader.start()
        while let sample = try await provider.next() {
            try sample.withUnsafeSampleBuffer { try append($0) }
        }
    } else {
        reader.add(output)
        guard reader.startReading() else { throw Failure.decode }
        while let buffer = output.copyNextSampleBuffer() {
            try append(buffer)
        }
    }
    guard reader.status == .completed, !rows.isEmpty else { throw Failure.decode }
    return rows
}

do {
    guard CommandLine.arguments.count == 2 else { throw Failure.invalidInput }
    let url = URL(fileURLWithPath: CommandLine.arguments[1])
    let rows = try await measure(AVURLAsset(url: url))
    FileHandle.standardOutput.write(try JSONEncoder().encode(rows))
} catch {
    FileHandle.standardError.write(Data("Cannot analyse dialogue clip: \(error)\n".utf8))
    exit(1)
}
