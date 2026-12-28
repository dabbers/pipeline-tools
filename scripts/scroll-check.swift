import CoreGraphics

@main
enum ScrollCheck {
    static func main() {
        // Never post these events to the session.
        for unit: CGScrollEventUnit in [.line, .pixel] {
            let event = CGEvent(scrollWheelEvent2Source: nil, units: unit, wheelCount: 2,
                                wheel1: -4, wheel2: 2, wheel3: 0)!
            let vertical: [CGEventField] = [.scrollWheelEventDeltaAxis1, .scrollWheelEventPointDeltaAxis1,
                                            .scrollWheelEventFixedPtDeltaAxis1]
            func snapshot() -> [Int64] { vertical.map { event.getIntegerValueField($0) } }
            let before = snapshot()
            let horizontal = event.getIntegerValueField(.scrollWheelEventDeltaAxis2)
            let source: ScrollSource = unit == .line ? .wheel : .continuous
            let other: ScrollSource = unit == .line ? .continuous : .wheel
            precondition(before.contains { $0 != 0 })
            other.transform(event)
            precondition(snapshot() == before)
            source.transform(event)
            precondition(snapshot() == before.map { -$0 }, "prior \(before), now \(snapshot())")
            precondition(event.getIntegerValueField(.scrollWheelEventDeltaAxis2) == horizontal)
            source.transform(event)
            precondition(snapshot() == before)
            event.setIntegerValueField(.scrollWheelEventMomentumPhase, value: 1)
            ScrollSource.wheel.transform(event)
            precondition(snapshot() == before)
        }
        print("Core Graphics wheel, continuous, horizontal and momentum checks passed")
    }
}
