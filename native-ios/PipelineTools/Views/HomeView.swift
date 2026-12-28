import SwiftUI

enum FlowStyle {
    static let colors: [(name: String, top: Color, bottom: Color)] = [
        ("Blue", Color(red: 0.40, green: 0.48, blue: 0.86), Color(red: 0.27, green: 0.35, blue: 0.74)),
        ("Pink", Color(red: 0.93, green: 0.58, blue: 0.84), Color(red: 0.84, green: 0.42, blue: 0.72)),
        ("Tan", Color(red: 0.80, green: 0.71, blue: 0.60), Color(red: 0.68, green: 0.58, blue: 0.46)),
        ("Yellow", Color(red: 0.95, green: 0.82, blue: 0.27), Color(red: 0.88, green: 0.72, blue: 0.20)),
        ("Gray", Color(red: 0.60, green: 0.63, blue: 0.67), Color(red: 0.47, green: 0.50, blue: 0.54)),
        ("Purple", Color(red: 0.70, green: 0.50, blue: 0.90), Color(red: 0.56, green: 0.38, blue: 0.80)),
        ("Red", Color(red: 0.93, green: 0.47, blue: 0.45), Color(red: 0.85, green: 0.35, blue: 0.35)),
        ("Green", Color(red: 0.38, green: 0.74, blue: 0.55), Color(red: 0.26, green: 0.62, blue: 0.44)),
        ("Teal", Color(red: 0.33, green: 0.70, blue: 0.78), Color(red: 0.22, green: 0.57, blue: 0.67)),
    ]

    static func colorIndex(_ flow: SavedFlow) -> Int {
        let index = flow.color ?? Int(flow.id.uuid.0)
        return ((index % colors.count) + colors.count) % colors.count
    }

    static func gradient(_ flow: SavedFlow) -> LinearGradient {
        let color = colors[colorIndex(flow)]
        return LinearGradient(colors: [color.top, color.bottom], startPoint: .top, endPoint: .bottom)
    }

    static func symbol(_ flow: SavedFlow) -> String {
        flow.symbol ?? flow.steps.first?.tool?.symbol ?? "square.stack.3d.up.fill"
    }
}

/// The library of flows: a grid of cards. Tap a card to edit it, or its play button to run it.
struct HomeView: View {
    @Environment(PipelineModel.self) private var model
    @State private var search = ""
    @State private var renaming: SavedFlow?

    private var flows: [SavedFlow] {
        search.isEmpty ? model.flows : model.flows.filter {
            $0.name.localizedCaseInsensitiveContains(search)
                || PipelineModel.summary($0.steps).localizedCaseInsensitiveContains(search)
        }
    }

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.path) {
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 14)], spacing: 14) {
                    ForEach(flows) { flow in
                        FlowCard(flow: flow)
                            .contextMenu { FlowActions(flow: flow, renaming: $renaming) }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 96)
            }
            .navigationTitle("All Flows")
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always))
            .overlay {
                if model.flows.isEmpty {
                    ContentUnavailableView("No Flows", systemImage: "square.stack.3d.up",
                                           description: Text("Tap + to build your first flow."))
                } else if flows.isEmpty {
                    ContentUnavailableView.search(text: search)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                Button {
                    model.newFlow()
                } label: {
                    Image(systemName: "plus")
                        .font(.title2.weight(.semibold))
                        .frame(width: 56, height: 56)
                        .background(.regularMaterial, in: Circle())
                        .overlay(Circle().strokeBorder(.quaternary))
                }
                .tint(.primary)
                .padding(20)
                .accessibilityLabel("New Flow")
            }
            .navigationDestination(for: UUID.self) { _ in FlowEditorView() }
            .renameAlert($renaming)
        }
    }
}

private struct FlowCard: View {
    @Environment(PipelineModel.self) private var model
    let flow: SavedFlow

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                Image(systemName: FlowStyle.symbol(flow))
                    .font(.title2.weight(.semibold))
                    .frame(height: 34)
                    .accessibilityHidden(true)
                Spacer()
                Button {
                    model.play(flow)
                } label: {
                    Image(systemName: "play.fill")
                        .font(.footnote)
                        .frame(width: 34, height: 34)
                        .background(.white.opacity(0.22), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Run \(flow.name)")
            }
            Spacer(minLength: 8)
            Text(flow.name)
                .font(.headline)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
        }
        .foregroundStyle(.white)
        .padding(14)
        .frame(maxWidth: .infinity, minHeight: 118, maxHeight: 118, alignment: .leading)
        .background(FlowStyle.gradient(flow), in: RoundedRectangle(cornerRadius: 24))
        .contentShape(RoundedRectangle(cornerRadius: 24))
        .onTapGesture { model.open(flow) }
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Edit") { model.open(flow) }
    }
}

/// Rename, recolor, duplicate and delete: shared by the card menu and the editor's title menu.
struct FlowActions: View {
    @Environment(PipelineModel.self) private var model
    let flow: SavedFlow
    @Binding var renaming: SavedFlow?

    var body: some View {
        Button("Rename", systemImage: "pencil") { renaming = flow }
        Menu("Color", systemImage: "paintpalette") {
            ForEach(Array(FlowStyle.colors.enumerated()), id: \.offset) { index, color in
                Button {
                    model.setColor(index, for: flow.id)
                } label: {
                    if FlowStyle.colorIndex(flow) == index {
                        Label(color.name, systemImage: "checkmark")
                    } else {
                        Text(color.name)
                    }
                }
            }
        }
        Button("Duplicate", systemImage: "plus.square.on.square") { model.duplicate(flow) }
        Divider()
        Button("Delete", systemImage: "trash", role: .destructive) { model.delete(flow) }
    }
}

private struct RenameAlert: ViewModifier {
    @Environment(PipelineModel.self) private var model
    @Binding var renaming: SavedFlow?
    @State private var name = ""

    func body(content: Content) -> some View {
        content
            .alert("Rename Flow", isPresented: .init(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
                TextField("Name", text: $name)
                Button("Save") {
                    if let renaming { model.rename(renaming.id, to: name) }
                }
                Button("Cancel", role: .cancel) {}
            }
            .onChange(of: renaming?.id) { _, _ in name = renaming?.name ?? "" }
    }
}

extension View {
    func renameAlert(_ renaming: Binding<SavedFlow?>) -> some View {
        modifier(RenameAlert(renaming: renaming))
    }
}
