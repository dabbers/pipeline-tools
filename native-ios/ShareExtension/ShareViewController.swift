import UIKit
import UniformTypeIdentifiers

/// Receives a video, image, file or text from the share sheet, lets the user
/// pick a saved flow, hands the item to the app through the shared inbox, and opens the app.
@objc(ShareViewController)
final class ShareViewController: UIViewController, UITableViewDataSource, UITableViewDelegate {
    private struct Choice {
        let id: String
        let name: String
        let summary: String
    }

    private let label = UILabel()
    private let spinner = UIActivityIndicatorView(style: .large)
    private let status = UIStackView()
    private let table = UITableView(frame: .zero, style: .insetGrouped)
    private var choices: [Choice] = []
    private var delivery: Task<Bool, Never>?
    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground

        let index = FlowIndex.read()
        if !index.flows.isEmpty {
            choices = index.flows.map { Choice(id: $0.id.uuidString, name: $0.name, summary: $0.summary.isEmpty ? "No steps yet" : $0.summary) }
        }

        let navigation = UINavigationBar()
        let item = UINavigationItem(title: "Run a Flow")
        item.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in
            self?.cancel()
        })
        navigation.items = [item]
        navigation.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(navigation)

        table.dataSource = self
        table.delegate = self
        table.translatesAutoresizingMaskIntoConstraints = false
        table.isHidden = choices.isEmpty
        view.addSubview(table)

        label.text = "Sending to Pipeline…"
        label.font = .preferredFont(forTextStyle: .headline)
        label.textAlignment = .center
        label.numberOfLines = 0
        spinner.startAnimating()
        status.addArrangedSubview(spinner)
        status.addArrangedSubview(label)
        status.axis = .vertical
        status.spacing = 16
        status.translatesAutoresizingMaskIntoConstraints = false
        status.isHidden = !choices.isEmpty
        view.addSubview(status)

        NSLayoutConstraint.activate([
            navigation.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            navigation.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            navigation.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            table.topAnchor.constraint(equalTo: navigation.bottomAnchor),
            table.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            table.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            table.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            status.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            status.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            status.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        // Copy the item while the user is choosing.
        delivery = Task { await deliverAll() }
        if choices.isEmpty { Task { await send(flow: FlowIndex.currentPipeline) } }
    }

    // MARK: Flow list

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { choices.count }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let choice = choices[indexPath.row]
        let cell = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        var content = cell.defaultContentConfiguration()
        content.text = choice.name
        content.secondaryText = choice.summary
        content.secondaryTextProperties.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        content.secondaryTextProperties.color = .secondaryLabel
        content.secondaryTextProperties.numberOfLines = 2
        content.image = UIImage(systemName: choice.id == FlowIndex.currentPipeline ? "square.and.pencil" : "play.circle.fill")
        cell.contentConfiguration = content
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        table.isHidden = true
        status.isHidden = false
        Task { await send(flow: choices[indexPath.row].id) }
    }

    // MARK: Delivery

    private func send(flow: String) async {
        guard SharedInbox.directory != nil else {
            return finish(message: "Pipeline's shared storage isn't available.")
        }
        guard await delivery?.value == true else { return finish(message: "Pipeline can't use this item.") }
        FlowIndex.pendingFlow = flow
        openApp()
        // If the app couldn't be opened directly, it picks the item up next time it's opened.
        finish(message: "Sent. Open Pipeline to continue.", delay: 0.6)
    }

    private func cancel() {
        delivery?.cancel()
        SharedInbox.clear()
        extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    }

    private func deliverAll() async -> Bool {
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        guard let inbox = SharedInbox.directory else { return false }
        SharedInbox.clear()
        FlowIndex.pendingFlow = nil
        var delivered = false
        for (index, provider) in providers.enumerated() {
            // Numbered so the app keeps the order they were selected in.
            if await deliver(provider, to: inbox, prefix: String(format: "%02d-", index)) { delivered = true }
        }
        return delivered
    }

    private func deliver(_ provider: NSItemProvider, to inbox: URL, prefix: String) async -> Bool {
        for type in [UTType.movie, .image, .pdf, .audio] where provider.hasItemConformingToTypeIdentifier(type.identifier) {
            return await copyFile(from: provider, type: type, to: inbox, prefix: prefix)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
           let url = try? await provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier) as? URL {
            return copy(url, to: inbox, prefix: prefix)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
           let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
            return write(text, to: inbox, prefix: prefix)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
           let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
            return url.isFileURL ? copy(url, to: inbox, prefix: prefix) : write(url.absoluteString, to: inbox, prefix: prefix)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.data.identifier) {
            return await copyFile(from: provider, type: .data, to: inbox, prefix: prefix)
        }
        return false
    }

    private func copyFile(from provider: NSItemProvider, type: UTType, to inbox: URL, prefix: String) async -> Bool {
        await withCheckedContinuation { continuation in
            // The file only exists until this callback returns, so copy it here.
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                continuation.resume(returning: url.map { self.copy($0, to: inbox, prefix: prefix) } ?? false)
            }
        }
    }

    private func copy(_ url: URL, to inbox: URL, prefix: String) -> Bool {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let name = url.lastPathComponent.isEmpty ? "shared" : url.lastPathComponent
        return (try? FileManager.default.copyItem(at: url, to: inbox.appendingPathComponent(prefix + name))) != nil
    }

    private func write(_ text: String, to inbox: URL, prefix: String) -> Bool {
        (try? text.write(to: inbox.appendingPathComponent(prefix + "shared.txt"), atomically: true, encoding: .utf8)) != nil
    }

    /// Extensions have no direct API for opening their app, so this asks the
    /// hosting application object, found through the responder chain, to open the URL.
    private func openApp() {
        let selector = NSSelectorFromString("openURL:options:completionHandler:")
        var responder: UIResponder? = self
        while let current = responder {
            if NSStringFromClass(type(of: current)).hasSuffix("Application"), current.responds(to: selector),
               let method = current.method(for: selector) {
                typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, Any?) -> Void
                unsafeBitCast(method, to: Open.self)(current, selector, SharedInbox.openURL as NSURL, [:], nil)
                return
            }
            responder = current.next
        }
    }

    private func finish(message: String, delay: TimeInterval = 1.4) {
        label.text = message
        spinner.stopAnimating()
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil)
        }
    }
}
