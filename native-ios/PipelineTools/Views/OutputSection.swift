import AVKit
import PDFKit
import SwiftUI

struct OutputSection: View {
    @Environment(PipelineModel.self) private var model
    let output: PipelineOutput

    @State private var saved = false
    @State private var copied = false

    private var values: [PipeValue] { output.values }
    private var single: PipeValue? { values.count == 1 ? values[0] : nil }

    var body: some View {
        Section {
            ForEach(values) { value in
                OutputItem(value: value, video: output.video, showName: values.count > 1)
            }
            summary

            if values.allSatisfy({ $0.text != nil }) {
                Button(copied ? "Copied" : (single == nil ? "Copy All" : "Copy"),
                       systemImage: copied ? "checkmark" : "doc.on.doc") {
                    UIPasteboard.general.string = values.compactMap(\.text).joined(separator: "\n")
                    copied = true
                }
            }
            if values.allSatisfy({ $0.type == .video || $0.type == .image }) {
                Button(saved ? "Saved to Photos" : (single == nil ? "Save All to Photos" : "Save to Photos"),
                       systemImage: saved ? "checkmark" : "square.and.arrow.down") {
                    Task { saved = await model.saveToPhotos(values) }
                }
                .disabled(saved)
            }
            let urls = values.compactMap { $0.shareURL() }
            if !urls.isEmpty {
                ShareLink(items: urls) {
                    Label(single == nil ? "Share All" : "Share", systemImage: "square.and.arrow.up")
                }
            }
            Button("Use as Input", systemImage: "arrow.uturn.up") {
                withAnimation { model.useOutputAsInput() }
            }
        } header: {
            Text(single == nil ? "Output · \(values.count) items" : "Output")
        }
        .disabled(model.isRunning)
    }

    private var summary: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let saved = output.savedFraction {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(Format.bytes(output.inputBytes)).foregroundStyle(.secondary).strikethrough()
                    Image(systemName: "arrow.right").foregroundStyle(.secondary).imageScale(.small)
                    Text(Format.bytes(output.bytes)).fontWeight(.bold)
                    if saved > 0.005 {
                        Text("\(Int((saved * 100).rounded()))% smaller")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.green)
                    }
                }
                .font(.title3)
                if saved <= 0.005 {
                    Label("The output isn't smaller than the input.", systemImage: "exclamationmark.triangle")
                        .font(.footnote)
                        .foregroundStyle(.orange)
                }
            }
            Text(details)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }

    private var details: String {
        var parts: [String] = []
        if let value = single {
            parts += OutputItem.facts(value, video: output.video)
        }
        if output.savedFraction == nil { parts.append(Format.bytes(output.bytes)) }
        parts.append("took \(String(format: "%.1f", output.elapsed))s")
        return parts.joined(separator: " · ")
    }
}

/// The preview of one output value.
private struct OutputItem: View {
    let value: PipeValue
    let video: VideoInfo?
    let showName: Bool

    @State private var player: AVPlayer?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            preview
            if showName {
                Text(([value.text == nil ? value.name : nil] + Self.facts(value, video: nil) + [Format.bytes(value.byteCount)])
                    .compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .onAppear {
            if let url = value.url, value.type == .video || value.type == .audio { player = AVPlayer(url: url) }
        }
        .onDisappear { player?.pause() }
    }

    static func facts(_ value: PipeValue, video: VideoInfo?) -> [String] {
        if let video {
            return [Format.resolution(video.size), "\(Int(video.fps.rounded())) fps", video.codecName,
                    Format.bitrate(video.videoBitrate)]
        } else if value.type == .image, let url = value.url, let size = ImageSize.of(url) {
            return [Format.resolution(size), url.pathExtension.uppercased()]
        } else if let text = value.text {
            return ["\(text.count) chars"]
        } else if let url = value.url {
            return [url.pathExtension.uppercased()]
        }
        return []
    }

    @ViewBuilder
    private var preview: some View {
        switch value.type {
        case .text:
            let text = value.text ?? ""
            ScrollView {
                Text(text.count > 20_000 ? String(text.prefix(20_000)) + "\n…" : text)
                    .font(.callout.monospaced())
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(maxHeight: showName ? 120 : 260)
        case .image:
            if let url = value.url, let image = UIImage(contentsOfFile: url.path) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: showName ? 200 : 320)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }
        case .video:
            VideoPlayer(player: player)
                .aspectRatio((video?.size.width ?? 16) / max(1, video?.size.height ?? 9), contentMode: .fit)
                .frame(maxWidth: .infinity, maxHeight: showName ? 220 : 340)
                .clipShape(RoundedRectangle(cornerRadius: 10))
        case .audio:
            VideoPlayer(player: player)
                .frame(height: 70)
                .clipShape(RoundedRectangle(cornerRadius: 10))
        case .pdf:
            if let url = value.url, let document = PDFDocument(url: url), let page = document.page(at: 0) {
                HStack(spacing: 14) {
                    Image(uiImage: page.thumbnail(of: CGSize(width: 240, height: 320), for: .mediaBox))
                        .resizable()
                        .scaledToFit()
                        .frame(height: 150)
                        .border(.quaternary)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(value.name).font(.subheadline.weight(.medium))
                        Text("\(document.pageCount) \(document.pageCount == 1 ? "page" : "pages")")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            } else {
                Label(value.name, systemImage: value.type.symbol)
            }
        case .binary:
            Label(value.name, systemImage: value.type.symbol)
        }
    }
}
