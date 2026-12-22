// Собирает MP4 (H.264) из кадров с метками времени: frames.txt — строки «файл секунды».
import AVFoundation
import CoreImage
import ImageIO
let args = CommandLine.arguments
let out = URL(fileURLWithPath: args.count > 1 ? args[1] : "demo.mp4")
try? FileManager.default.removeItem(at: out)
let lines = try! String(contentsOfFile: "frames.txt", encoding: .utf8).split(separator: "\n")
let W = 1280, H = 720
let writer = try! AVAssetWriter(outputURL: out, fileType: .mp4)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: W, AVVideoHeightKey: H,
  AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 5_000_000, AVVideoMaxKeyFrameIntervalKey: 60]])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: W, kCVPixelBufferHeightKey as String: H])
writer.shouldOptimizeForNetworkUse = true
writer.add(input); writer.startWriting(); writer.startSession(atSourceTime: .zero)
let ctx = CIContext()
var lastT = -1.0
var lastBuf: CVPixelBuffer? = nil
for line in lines {
  let parts = line.split(separator: " "); guard parts.count == 2, let t = Double(parts[1]) else { continue }
  if t - lastT < 1.0 / 61 { continue }   // не чаще ~60 к/с
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: String(parts[0])) as CFURL, nil),
        let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { continue }
  var pb: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
  ctx.render(CIImage(cgImage: img), to: pb!)
  while !input.isReadyForMoreMediaData { usleep(2000) }
  adaptor.append(pb!, withPresentationTime: CMTime(seconds: t, preferredTimescale: 600))
  lastT = t; lastBuf = pb
}
// последний кадр держим ещё полсекунды
if let pb = lastBuf { while !input.isReadyForMoreMediaData { usleep(2000) }; adaptor.append(pb, withPresentationTime: CMTime(seconds: lastT + 0.5, preferredTimescale: 600)) }
input.markAsFinished()
let sem = DispatchSemaphore(value: 0)
writer.finishWriting { sem.signal() }
sem.wait()
print(writer.status == .completed ? "MP4 готов: \(out.path)" : "ошибка: \(String(describing: writer.error))")
