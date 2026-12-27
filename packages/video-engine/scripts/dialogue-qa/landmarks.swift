// Extract one mouth aperture measurement per presentation timestamp, locally on macOS.
import AVFoundation
import Foundation
import Vision

struct Sample: Encodable {
    let time: Double
    let faces: Int
    let opening: Double?
    let eyes: [Double]?
    let width: Double?
    let mouth: [Double]?
    let inner: [[Double]]?
    let outer: [[Double]]?
    let handNearFace: Bool?
}

struct Geometry {
    let aperture: Double
    let eyes: [Double]
    let width: Double
    let mouth: [Double]
    let inner: [[Double]]
    let outer: [[Double]]?
}

func geometry(_ face: VNFaceObservation, _ size: CGSize) -> Geometry? {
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
    let local = lip.map { (($0.x-a.x)*(b.x-a.x) + ($0.y-a.y)*(b.y-a.y)) / (distance*distance) }
    let mid = center(lip)
    return Geometry(aperture: abs(twiceArea) / (2 * distance * distance),
                    eyes: [a.x, size.height-a.y, b.x, size.height-b.y],
                    width: local.max()! - local.min()!, mouth: [mid.x, size.height-mid.y],
                    inner: lip.map { [$0.x, size.height-$0.y] },
                    outer: landmarks.outerLips?.pointsInImage(imageSize: size).map { [$0.x, size.height-$0.y] })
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
            let hands = VNDetectHumanHandPoseRequest()
            let detailed = CommandLine.arguments.last == "--detail"
            let requests: [VNRequest] = detailed ? [req, hands] : [req]
            try VNImageRequestHandler(cvPixelBuffer: image, options: [:]).perform(requests)
            let faces = req.results ?? []
            let value = faces.count == 1 ? geometry(faces[0], size) : nil
            var near: Bool?
            if detailed, faces.count == 1 {
                let box = faces[0].boundingBox.insetBy(dx: -0.03, dy: -0.06)
                near = try (hands.results ?? []).contains { hand in
                    try hand.recognizedPoints(.all).values.filter {
                        $0.confidence > 0.45 && box.contains($0.location)
                    }.count >= 2
                }
            }
            rows.append(Sample(time: CMSampleBufferGetPresentationTimeStamp(buffer).seconds,
                               faces: faces.count, opening: value?.aperture,
                               eyes: detailed ? value?.eyes : nil, width: detailed ? value?.width : nil,
                               mouth: detailed ? value?.mouth : nil,
                               inner: detailed ? value?.inner : nil, outer: detailed ? value?.outer : nil,
                               handNearFace: near))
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
    guard CommandLine.arguments.count == 2 || (CommandLine.arguments.count == 3 && CommandLine.arguments[2] == "--detail") else { throw Failure.invalidInput }
    let url = URL(fileURLWithPath: CommandLine.arguments[1])
    let rows = try await measure(AVURLAsset(url: url))
    FileHandle.standardOutput.write(try JSONEncoder().encode(rows))
} catch {
    FileHandle.standardError.write(Data("Cannot analyse dialogue clip: \(error)\n".utf8))
    exit(1)
}
