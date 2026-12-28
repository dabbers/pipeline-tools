import ApplicationServices
import Foundation

enum ScrollSource: String {
    case wheel, continuous

    func transform(_ event: CGEvent) {
        guard event.type == .scrollWheel else { return }
        let precise = event.getIntegerValueField(.scrollWheelEventIsContinuous) != 0 ||
            event.getIntegerValueField(.scrollWheelEventScrollPhase) != 0 ||
            event.getIntegerValueField(.scrollWheelEventMomentumPhase) != 0
        guard precise == (self == .continuous) else { return }

        // Leave horizontal scroll and modifier state untouched. Different
        // consumers use the line, point, or 16.16 fixed-point delta.
        // Writing the line delta recalculates both other fields in Core Graphics.
        let lines = event.getIntegerValueField(.scrollWheelEventDeltaAxis1)
        let points = event.getIntegerValueField(.scrollWheelEventPointDeltaAxis1)
        let fixed = event.getIntegerValueField(.scrollWheelEventFixedPtDeltaAxis1)
        event.setIntegerValueField(.scrollWheelEventDeltaAxis1, value: 0 &- lines)
        event.setIntegerValueField(.scrollWheelEventPointDeltaAxis1, value: 0 &- points)
        event.setIntegerValueField(.scrollWheelEventFixedPtDeltaAxis1, value: 0 &- fixed)
    }
}

#if !SCROLL_TEST
@main
enum ScrollSession {
    static let source = ScrollSource(rawValue: CommandLine.arguments.last ?? "")
    static func main() {
        guard source != nil, AXIsProcessTrusted() else { exit(2) }
        // Request scroll events only, for this session only. Terminate if
        // macOS disables the tap or the editor ends its control pipe.
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap,
            options: .defaultTap, eventsOfInterest: 1 << CGEventType.scrollWheel.rawValue,
            callback: { _, type, event, _ in
                if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                    CFRunLoopStop(CFRunLoopGetCurrent())
                } else if type == .scrollWheel {
                    ScrollSession.source?.transform(event)
                }
                return Unmanaged.passUnretained(event)
            }, userInfo: nil) else { exit(2) }
        let loop = CFRunLoopGetCurrent()
        let port = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(loop, port, .commonModes)
        FileHandle.standardInput.readabilityHandler = { file in
            _ = file.availableData
            file.readabilityHandler = nil
            DispatchQueue.main.async { CFRunLoopStop(CFRunLoopGetMain()) }
        }
        CGEvent.tapEnable(tap: tap, enable: true)
        CFRunLoopRun()
        CFMachPortInvalidate(tap)
    }
}
#endif
