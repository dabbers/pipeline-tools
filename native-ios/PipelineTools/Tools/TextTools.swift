import CryptoKit
import Foundation
import NaturalLanguage

enum TextTools {
    static func run(_ step: Step, on value: PipeValue, progress: @escaping @Sendable (Double) -> Void) async throws -> PipeValue {
        // Tools that turn text into something else, or take a while.
        if let input = value.text {
            switch step.toolID {
            case "text.qr-code": return try ImageTools.qrCode(step, text: input)
            case "text.speak": return try await SpeechTools.speak(step, text: input, progress: progress)
            case "text.translate": return .text(try await LanguageTools.translate(input, from: step["from"], to: step["to"]))
            case "text.summarize", "text.ask-ai":
                return .text(try await LanguageTools.run(instruction: step.toolID == "text.ask-ai" ? step["instruction"] : nil,
                    style: step["style"], length: step["length"], text: input, progress: progress))
            default: break
            }
        }
        return try run(step, on: value)
    }

    static func run(_ step: Step, on value: PipeValue) throws -> PipeValue {
        // Tools that also accept files work on raw bytes.
        switch step.toolID {
        case "text.base64-encode":
            var result = try value.data().base64EncodedString()
            if step.bool("urlSafe") {
                result = result.replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
                while result.hasSuffix("=") { result.removeLast() }
            }
            return .text(result)
        case "text.uri-encode":
            let mime = step["mimeType"].isEmpty ? value.mimeType : step["mimeType"]
            return .text("data:\(mime);base64,\(try value.data().base64EncodedString())")
        case "text.hash":
            return .text(hash(try value.data(), algorithm: step["algorithm"]))
        default: break
        }

        guard let input = value.text else { throw PipelineError.failed("\(step.tool?.name ?? "This tool") needs text.") }
        return .text(try transform(step, input))
    }

    private static func transform(_ step: Step, _ input: String) throws -> String {
        switch step.toolID {
        case "text.csv-json", "text.json-csv", "text.csv-table", "text.diff", "text.regex", "text.hex",
             "text.uuid", "text.inspect-uuid", "text.coordinates", "text.lorem", "text.password", "text.jwt-decode":
            guard let tool = step.tool else { throw PipelineError.failed("Unknown text action.") }
            let args = Dictionary(uniqueKeysWithValues: tool.params.map { ($0.key, step[$0.key]) })
            return try SharedAction.run("developer/" + tool.name, data: input, params: args)
        case "text.unicode":
            return input.unicodeScalars.map { String($0) + String(format: " U+%04X", $0.value) }.joined(separator: "\n")
        case "text.clean-link":
            guard var url = URLComponents(string: input.trimmingCharacters(in: .whitespacesAndNewlines)),
                  ["https", "http"].contains(url.scheme?.lowercased() ?? ""), url.host != nil else {
                throw PipelineError.failed("Enter a web link.")
            }
            // Keep percent escapes, duplicate fields and ordering on unrelated parameters.
            let kept = url.percentEncodedQueryItems?.filter { item in
                let key = (item.name.removingPercentEncoding ?? item.name).lowercased()
                return !key.hasPrefix("utm_") && !["fbclid", "gclid", "msclkid"].contains(key)
            } ?? []
            url.percentEncodedQueryItems = kept.isEmpty ? nil : kept
            guard let result = url.string else { throw PipelineError.failed("Invalid web link.") }
            return result
        case "text.extract": return try extract(step, input)
        case "text.lines": return lines(step["operation"], input)
        case "text.filter-lines": return try filterLines(step, input)
        case "text.change-case": return changeCase(step["style"], input)
        case "text.count": return String(count(step["unit"], input))
        case "text.length": return String(input.count)
        case "text.bytes":
            switch step["encoding"] {
            case "utf-16": return String(input.utf16.count * 2)
            case "ascii": return String(input.utf16.count)
            default: return String(input.utf8.count)
            }
        case "text.base":
            let (from, to) = (step.int("from") ?? 10, step.int("to") ?? 16)
            guard (2...36).contains(from), (2...36).contains(to) else { throw PipelineError.failed("Bases must be 2–36.") }
            guard let number = Int(input.trimmingCharacters(in: .whitespacesAndNewlines), radix: from) else {
                throw PipelineError.failed("Invalid number for base \(from).")
            }
            return String(number, radix: to)
        case "text.base64-decode":
            var data = input.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            while data.count % 4 != 0 { data += "=" }
            guard let decoded = Data(base64Encoded: data, options: .ignoreUnknownCharacters) else {
                throw PipelineError.failed("The input isn't valid Base64.")
            }
            guard let string = String(data: decoded, encoding: .utf8) else {
                throw PipelineError.failed("The decoded data isn't text.")
            }
            return string
        case "text.json-format":
            return try JSONText.reformat(input, indent: max(0, step.int("indent") ?? 2), sortKeys: step.bool("sortKeys"))
        case "text.json-minify":
            return try JSONText.reformat(input, indent: nil, sortKeys: false)
        case "text.remove-slashes":
            return [("\\\\", "\\"), ("\\\"", "\""), ("\\'", "'"), ("\\n", "\n"), ("\\r", "\r"), ("\\t", "\t")]
                .reduce(input) { $0.replacingOccurrences(of: $1.0, with: $1.1) }
        case "text.url-encode":
            var allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
            if !step.bool("component") { allowed.insert(charactersIn: ";/?:@&=+$,#") }
            return input.addingPercentEncoding(withAllowedCharacters: allowed) ?? input
        case "text.url-decode":
            guard let decoded = input.removingPercentEncoding else { throw PipelineError.failed("Malformed URL encoding.") }
            return decoded
        case "text.pad-left", "text.pad-right":
            let pad = step["char"].isEmpty ? " " : step["char"]
            let missing = (step.int("length") ?? 0) - input.count
            guard missing > 0 else { return input }
            let filler = String(String(repeating: pad, count: missing / pad.count + 1).prefix(missing))
            return step.toolID == "text.pad-left" ? filler + input : input + filler
        case "text.trim-left", "text.trim-right":
            let char = step["char"].isEmpty ? " " : step["char"]
            var result = Substring(input)
            if step.toolID == "text.trim-left" {
                while result.hasPrefix(char) { result = result.dropFirst(char.count) }
            } else {
                while result.hasSuffix(char) { result = result.dropLast(char.count) }
            }
            return String(result)
        case "text.reverse": return String(input.reversed())
        case "text.uppercase": return input.uppercased()
        case "text.lowercase": return input.lowercased()
        case "text.split":
            let delimiter = step["delimiter"].isEmpty ? "," : step["delimiter"]
            let parts = input.components(separatedBy: delimiter)
            let index = step.int("index") ?? 0
            guard parts.indices.contains(index) else {
                throw PipelineError.failed("Index \(index) out of range (0-\(parts.count - 1)).")
            }
            return parts[index]
        case "text.replace":
            return try replace(input, step)
        default:
            throw PipelineError.failed("Unknown text tool \(step.toolID).")
        }
    }

    private static func replace(_ input: String, _ step: Step) throws -> String {
        let find = step["find"]
        guard !find.isEmpty else { throw PipelineError.failed("Find pattern is required.") }
        guard step.bool("regex") else { return input.replacingOccurrences(of: find, with: step["replace"]) }

        let flags = step["flags"]
        var options: NSRegularExpression.Options = []
        if flags.contains("i") { options.insert(.caseInsensitive) }
        if flags.contains("m") { options.insert(.anchorsMatchLines) }
        if flags.contains("s") { options.insert(.dotMatchesLineSeparators) }
        let regex: NSRegularExpression
        do {
            regex = try NSRegularExpression(pattern: find, options: options)
        } catch {
            throw PipelineError.failed("Invalid regular expression.")
        }
        let whole = NSRange(input.startIndex..., in: input)
        if flags.contains("g") {
            return regex.stringByReplacingMatches(in: input, range: whole, withTemplate: step["replace"])
        }
        guard let first = regex.firstMatch(in: input, range: whole) else { return input }
        return regex.stringByReplacingMatches(in: input, range: first.range, withTemplate: step["replace"])
    }

    private static func hash(_ data: Data, algorithm: String) -> String {
        let digest: any Sequence<UInt8> = switch algorithm {
        case "md5": Insecure.MD5.hash(data: data)
        case "sha1": Insecure.SHA1.hash(data: data)
        case "sha512": SHA512.hash(data: data)
        default: SHA256.hash(data: data)
        }
        return digest.map { String(format: "%02x", $0) }.joined()
    }
}

/// Re-indents or minifies JSON by walking its characters, so key order and
/// number formatting are left exactly as written.
enum JSONText {
    static func reformat(_ input: String, indent: Int?, sortKeys: Bool) throws -> String {
        var source = input
        do {
            let object = try JSONSerialization.jsonObject(with: Data(input.utf8), options: .fragmentsAllowed)
            if sortKeys {
                let sorted = try JSONSerialization.data(
                    withJSONObject: object, options: [.sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes])
                source = String(decoding: sorted, as: UTF8.self)
            }
        } catch {
            throw PipelineError.failed("The input isn't valid JSON.")
        }

        var out = ""
        var depth = 0
        var inString = false
        var escaped = false
        let characters = Array(source)
        func newline() {
            guard let indent else { return }
            out += "\n" + String(repeating: " ", count: depth * indent)
        }

        for (i, c) in characters.enumerated() {
            if inString {
                out.append(c)
                if escaped { escaped = false } else if c == "\\" { escaped = true } else if c == "\"" { inString = false }
                continue
            }
            switch c {
            case "\"":
                inString = true
                out.append(c)
            case "{", "[":
                out.append(c)
                // Keep empty containers on one line.
                let next = characters[(i + 1)...].first { !$0.isWhitespace }
                if next == "}" || next == "]" { continue }
                depth += 1
                newline()
            case "}", "]":
                let previous = characters[..<i].last { !$0.isWhitespace }
                if previous != "{" && previous != "[" {
                    depth -= 1
                    newline()
                }
                out.append(c)
            case ",":
                out.append(c)
                newline()
            case ":":
                out += indent == nil ? ":" : ": "
            case _ where c.isWhitespace:
                continue
            default:
                out.append(c)
            }
        }
        return out
    }
}

// MARK: - Finding and reshaping

extension TextTools {
    private static func matches(_ pattern: String, in input: String, options: NSRegularExpression.Options = []) throws -> [String] {
        let regex = try NSRegularExpression(pattern: pattern, options: options)
        let whole = NSRange(input.startIndex..., in: input)
        return regex.matches(in: input, range: whole).compactMap { Range($0.range, in: input).map { String(input[$0]) } }
    }

    private static func extract(_ step: Step, _ input: String) throws -> String {
        var found: [String] = []
        var covered: [NSRange] = []
        var places: [Int] = []
        func detect(_ types: NSTextCheckingResult.CheckingType, _ pick: (NSTextCheckingResult, String) -> String?) throws {
            let detector = try NSDataDetector(types: types.rawValue)
            for match in detector.matches(in: input, range: NSRange(input.startIndex..., in: input)) {
                guard let range = Range(match.range, in: input) else { continue }
                covered.append(match.range)
                if let value = pick(match, String(input[range])) {
                    found.append(value)
                    places.append(match.range.location)
                }
            }
        }
        switch step["kind"] {
        case "emails":
            found = try matches(#"[A-Z0-9a-z._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}"#, in: input)
        case "phone-numbers":
            try detect(.phoneNumber) { match, text in match.phoneNumber ?? text }
        case "dates":
            // Written out in full, so "tomorrow at 5" becomes a time any later step can read.
            let withTime = ISO8601DateFormatter()
            withTime.timeZone = .current
            let dayOnly = ISO8601DateFormatter()
            dayOnly.timeZone = .current
            dayOnly.formatOptions = [.withFullDate]
            try detect(.date) { match, text in
                guard var date = match.date else { return nil }
                // "before Friday" and "due 3 May" are found as a span from now until then; the end is the date meant.
                if match.duration > 0, text.range(of: #"^(before|by|due|until|till|no later than)\b"#, options: [.regularExpression, .caseInsensitive]) != nil {
                    date += match.duration
                }
                // A date written without a time is reported at noon.
                let namesTime = text.range(of: #"\d:\d\d|\d\s?[ap]\.?m\b|noon|midnight|o'clock"#, options: [.regularExpression, .caseInsensitive]) != nil
                let parts = Calendar.current.dateComponents([.hour, .minute, .second], from: date)
                let atNoon = parts.hour == 12 && parts.minute == 0 && parts.second == 0
                return (atNoon && !namesTime ? dayOnly : withTime).string(from: date)
            }
            // The system misses some dates that are already in the standard form; those are taken as written.
            let standard = try NSRegularExpression(pattern: #"\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?\b"#)
            for match in standard.matches(in: input, range: NSRange(input.startIndex..., in: input))
            where !covered.contains(where: { NSIntersectionRange($0, match.range).length > 0 }) {
                if let range = Range(match.range, in: input) {
                    found.append(String(input[range]))
                    places.append(match.range.location)
                }
            }
            // Back into the order they appear in the text.
            found = zip(places, found).sorted { $0.0 < $1.0 }.map(\.1)
        case "addresses":
            try detect(.address) { _, text in
                text.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }
                    .filter { !$0.isEmpty }.joined(separator: ", ")
            }
        case "numbers":
            // A minus counts only at the start of a number (not the dashes in 555-0132), and
            // commas only as thousands separators, which are dropped so each line is a plain number.
            found = try matches(#"(?:(?<![\p{L}\p{N}])-)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?"#, in: input)
                .map { $0.replacingOccurrences(of: ",", with: "") }
        case "regex":
            let pattern = step["pattern"]
            guard !pattern.isEmpty else { throw PipelineError.failed("Extract is set to regex but has no pattern. Tap Regex on the step to enter one.") }
            let regex: NSRegularExpression
            do {
                regex = try NSRegularExpression(pattern: pattern, options: step.bool("ignoreCase") ? [.caseInsensitive] : [])
            } catch {
                throw PipelineError.failed("\"\(pattern)\" isn't a valid regular expression.")
            }
            // With groups in the pattern, the groups are what's wanted; several are joined by tabs.
            for match in regex.matches(in: input, range: NSRange(input.startIndex..., in: input)) {
                let groups = match.numberOfRanges > 1 ? Array(1..<match.numberOfRanges) : [0]
                found.append(groups.map { Range(match.range(at: $0), in: input).map { String(input[$0]) } ?? "" }.joined(separator: "\t"))
            }
        default:
            try detect(.link) { match, text in match.url?.scheme == "mailto" ? nil : text }
        }
        if step.bool("unique") {
            var seen = Set<String>()
            found = found.filter { seen.insert($0).inserted }
        }
        return found.joined(separator: "\n")
    }

    private static func splitLines(_ input: String) -> [String] {
        var lines = input.components(separatedBy: "\n").map { $0.hasSuffix("\r") ? String($0.dropLast()) : $0 }
        // A final line break doesn't start another line.
        if lines.last == "" { lines.removeLast() }
        return lines
    }

    private static func lines(_ operation: String, _ input: String) -> String {
        var lines = splitLines(input)
        switch operation {
        case "sort-descending": lines.sort { $0.localizedStandardCompare($1) == .orderedDescending }
        case "sort-numeric":
            // By the first number on each line; lines without one go last, in their original order.
            let keyed = lines.enumerated().map { index, line -> (Double?, Int, String) in
                let number = (try? matches(#"-?\d+(?:\.\d+)?"#, in: line))?.first.flatMap { Double($0) }
                return (number, index, line)
            }
            lines = keyed.sorted { a, b in
                switch (a.0, b.0) {
                case let (x?, y?): x != y ? x < y : a.1 < b.1
                case (nil, nil): a.1 < b.1
                default: a.0 != nil
                }
            }.map(\.2)
        case "reverse": lines.reverse()
        case "unique":
            var seen = Set<String>()
            lines = lines.filter { seen.insert($0).inserted }
        case "shuffle": lines.shuffle()
        case "trim": lines = lines.map { $0.trimmingCharacters(in: .whitespaces) }
        case "remove-empty": lines.removeAll { $0.trimmingCharacters(in: .whitespaces).isEmpty }
        case "number": lines = lines.enumerated().map { "\($0 + 1). \($1)" }
        default: lines.sort { $0.localizedStandardCompare($1) == .orderedAscending }
        }
        return lines.joined(separator: "\n")
    }

    private static func filterLines(_ step: Step, _ input: String) throws -> String {
        let match = step["match"]
        guard !match.isEmpty else { throw PipelineError.failed("Filter lines needs something to match.") }
        let ignoreCase = step.bool("ignoreCase")
        let keep = step["mode"] != "drop"
        var test: (String) -> Bool
        if step.bool("regex") {
            let regex: NSRegularExpression
            do {
                regex = try NSRegularExpression(pattern: match, options: ignoreCase ? [.caseInsensitive] : [])
            } catch {
                throw PipelineError.failed("\"\(match)\" isn't a valid regular expression.")
            }
            test = { regex.firstMatch(in: $0, range: NSRange($0.startIndex..., in: $0)) != nil }
        } else {
            test = { $0.range(of: match, options: ignoreCase ? [.caseInsensitive] : []) != nil }
        }
        return splitLines(input).filter { test($0) == keep }.joined(separator: "\n")
    }

    /// The words of an identifier or phrase: `fooBar baz_qux` → foo, Bar, baz, qux.
    private static func words(_ input: String) throws -> [String] {
        try matches(#"\p{Lu}+(?=\p{Lu}\p{Ll})|\p{Lu}?\p{Ll}+|\p{Lu}+|\p{N}+|[^\p{Lu}\p{Ll}\p{N}\s_\-.,;:/]+"#, in: input)
    }

    private static func changeCase(_ style: String, _ input: String) -> String {
        switch style {
        case "sentence":
            // Lowercase, then a capital at the start of the text, of each line, and after . ! ?
            var result = input.lowercased()
            guard let regex = try? NSRegularExpression(pattern: #"(?:^|[.!?…]["')\]]*\s+|\n\s*)[^\p{L}\p{N}\n]*(\p{Ll})"#) else { return result }
            let starts = regex.matches(in: result, range: NSRange(result.startIndex..., in: result))
                .compactMap { Range($0.range(at: 1), in: result) }
            for range in starts.reversed() {
                result.replaceSubrange(range, with: result[range].uppercased())
            }
            return result
        case "camel", "snake", "kebab":
            // Each line is treated as one name.
            return input.components(separatedBy: "\n").map { line in
                let parts = (try? words(line)) ?? []
                switch style {
                case "camel":
                    return parts.enumerated().map { $0 == 0 ? $1.lowercased() : $1.prefix(1).uppercased() + $1.dropFirst().lowercased() }.joined()
                case "snake": return parts.map { $0.lowercased() }.joined(separator: "_")
                default: return parts.map { $0.lowercased() }.joined(separator: "-")
                }
            }.joined(separator: "\n")
        default:
            return input.capitalized
        }
    }

    private static func count(_ unit: String, _ input: String) -> Int {
        func units(_ option: String.EnumerationOptions) -> Int {
            var total = 0
            input.enumerateSubstrings(in: input.startIndex..., options: [option, .substringNotRequired]) { _, _, _, _ in total += 1 }
            return total
        }
        switch unit {
        case "lines": return splitLines(input).count
        case "sentences": return units(.bySentences)
        case "paragraphs":
            return input.components(separatedBy: "\n").reduce(into: (count: 0, inside: false)) { state, line in
                let blank = line.trimmingCharacters(in: .whitespaces).isEmpty
                if !blank, !state.inside { state.count += 1 }
                state.inside = !blank
            }.count
        default: return units(.byWords)
        }
    }
}
