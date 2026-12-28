import SwiftUI

extension ToolCategory {
    var color: Color {
        switch self {
        case .video: .purple
        case .audio: .pink
        case .image: .orange
        case .pdf: .red
        case .text: .blue
        case .file: .teal
        }
    }
}

/// One action of a flow, shown as a card that reads like a sentence:
/// the tool's name followed by its settings as tappable tokens.
struct StepCard: View {
    @Binding var step: Step
    let issue: String?
    @Environment(\.editMode) private var editMode

    private var editing: Bool { editMode?.wrappedValue.isEditing == true }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: step.tool?.symbol ?? "questionmark")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.white)
                    .frame(width: 28, height: 28)
                    .background(step.tool?.category.color ?? .gray, in: RoundedRectangle(cornerRadius: 7))
                    .accessibilityHidden(true)

                TokenLayout(spacing: 6) {
                    Text(step.tool?.name ?? step.toolID)
                        .font(.body.weight(.semibold))
                        .padding(.vertical, 4)
                    ForEach(step.tool?.params ?? [], id: \.key) { spec in
                        ParamToken(spec: spec, value: Binding(get: { step[spec.key] }, set: { step[spec.key] = $0 }))
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                // Settings change only in edit mode, as do adding, removing and reordering.
                .allowsHitTesting(editing)

            }
            if let issue {
                Label(issue, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(.orange)
            }
        }
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 22))
    }
}

/// A setting of a step, shown as a blue token. Tap to change it.
private struct ParamToken: View {
    let spec: ParamSpec
    @Binding var value: String
    @State private var editing = false
    @State private var draft = ""
    @Environment(\.editMode) private var editMode

    var body: some View {
        switch spec.kind {
        case .choice(let options):
            Menu {
                Picker(spec.label, selection: $value) {
                    ForEach(options, id: \.self) { Text($0).tag($0) }
                }
            } label: {
                token(value, active: true)
            }
            .accessibilityLabel("\(spec.label): \(value)")
        case .password:
            Button {
                draft = ""
                editing = true
            } label: {
                token(value.isEmpty ? spec.label : "••••••", active: !value.isEmpty)
            }
            .buttonStyle(.borderless)
            .alert(spec.label, isPresented: $editing) {
                SecureField("Password", text: $draft)
                Button("Done") { value = draft; draft = "" }
                Button("Cancel", role: .cancel) { draft = "" }
            } message: {
                Text("Only for this run. The password won’t be saved.")
            }
        case .toggle:
            Button {
                value = value == "true" ? "false" : "true"
            } label: {
                token(spec.label, active: value == "true")
            }
            .buttonStyle(.borderless)
            .accessibilityValue(value == "true" ? "On" : "Off")
        case .number(let placeholder), .text(let placeholder):
            Button {
                draft = value
                editing = true
            } label: {
                token(value.isEmpty ? spec.label : "\(spec.label): \(value)", active: !value.isEmpty)
            }
            .buttonStyle(.borderless)
            .alert(spec.label, isPresented: $editing) {
                TextField(placeholder, text: $draft)
                    .keyboardType(isNumber ? .decimalPad : .default)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                Button("Done") { value = draft.trimmingCharacters(in: .whitespaces) }
                Button("Cancel", role: .cancel) {}
            }
        }
    }

    private var isNumber: Bool {
        if case .number = spec.kind { return true }
        return false
    }

    private func token(_ text: String, active: Bool) -> some View {
        Text(text)
            .font(.subheadline.weight(.medium))
            .lineLimit(1)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            // Blue marks a setting that can be tapped, which is only so while the flow is being edited.
            .foregroundStyle(tint(active))
            .background(tint(active).opacity(0.15), in: RoundedRectangle(cornerRadius: 8))
    }

    private func tint(_ active: Bool) -> Color {
        guard editMode?.wrappedValue.isEditing == true else { return active ? .primary : .secondary }
        return active ? .accentColor : .secondary
    }
}

/// Lays tokens out left to right, wrapping onto new lines.
struct TokenLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(width: proposal.width ?? .infinity, subviews: subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = arrange(width: bounds.width, subviews: subviews)
        for (subview, origin) in zip(subviews, result.origins) {
            subview.place(at: CGPoint(x: bounds.minX + origin.x, y: bounds.minY + origin.y),
                          proposal: ProposedViewSize(width: min(bounds.width, subview.sizeThatFits(.unspecified).width), height: nil))
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> (size: CGSize, origins: [CGPoint]) {
        var origins: [CGPoint] = []
        var (x, y, rowHeight, widest): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            origins.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
            widest = max(widest, x - spacing)
        }
        return (CGSize(width: min(widest, width), height: y + rowHeight), origins)
    }
}

/// The web tool's "Select a Tool" dialog: searchable, grouped by category,
/// filtered to tools that accept what the previous step produces.
struct ToolPicker: View {
    @Environment(\.dismiss) private var dismiss
    /// What the new step would receive, when known.
    let upstream: DataType?
    let onPick: (Tool) -> Void

    @State private var search = ""
    @State private var showAll = false
    /// The category the list is narrowed to; nil shows every category.
    @State private var focus: ToolCategory?

    var body: some View {
        NavigationStack {
            List {
                if let upstream {
                    Section {
                        Toggle("Show incompatible tools", isOn: $showAll)
                    } footer: {
                        Text("The new step will receive \(upstream.noun).")
                    }
                }
                ForEach(shown) { category in
                    let tools = visible(in: category)
                    if !tools.isEmpty {
                        Section(category.title) {
                            ForEach(tools) { tool in
                                Button {
                                    onPick(tool)
                                    dismiss()
                                } label: {
                                    row(tool)
                                }
                                .tint(.primary)
                            }
                        }
                    }
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                // Searching looks everywhere, so the category row steps aside.
                if search.isEmpty, available.count > 1 { categoryBar }
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search actions")
            .navigationTitle("Add Action")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    /// Categories with at least one tool to offer.
    private var available: [ToolCategory] {
        ToolCategory.allCases.filter { !visible(in: $0).isEmpty }
    }

    private var shown: [ToolCategory] {
        guard search.isEmpty, let focus, available.contains(focus) else { return ToolCategory.allCases }
        return [focus]
    }

    private var categoryBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                chip("All", color: .accentColor, selected: !available.contains { $0 == focus }) { focus = nil }
                ForEach(available) { category in
                    chip(category.title, color: category.color, selected: focus == category) { focus = category }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .background(.bar)
    }

    private func chip(_ title: String, color: Color, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.subheadline.weight(.medium))
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .foregroundStyle(selected ? Color.white : Color.primary)
                .background(selected ? color : Color(.secondarySystemGroupedBackground), in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func visible(in category: ToolCategory) -> [Tool] {
        ToolRegistry.all.filter { tool in
            guard tool.category == category else { return false }
            if let upstream, !showAll, !tool.inputs.contains(upstream) { return false }
            guard !search.isEmpty else { return true }
            return tool.name.localizedCaseInsensitiveContains(search)
                || tool.summary.localizedCaseInsensitiveContains(search)
                || tool.category.rawValue.localizedCaseInsensitiveContains(search)
        }
    }

    private func row(_ tool: Tool) -> some View {
        HStack(spacing: 12) {
            Image(systemName: tool.symbol)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.white)
                .frame(width: 28, height: 28)
                .background(tool.category.color, in: RoundedRectangle(cornerRadius: 7))
            VStack(alignment: .leading, spacing: 2) {
                Text(tool.name).font(.body.monospaced().weight(.medium))
                Text(tool.summary)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            HStack(spacing: 4) {
                Image(systemName: tool.inputs.count == 1 ? tool.inputs.first!.symbol : "doc")
                Image(systemName: "arrow.right").imageScale(.small)
                Image(systemName: tool.output.symbol)
            }
            .font(.caption)
            .foregroundStyle(.tertiary)
            .accessibilityHidden(true)
        }
    }
}
