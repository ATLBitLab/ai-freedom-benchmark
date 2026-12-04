import SwiftUI
import UIKit

/// Accents from the site's "Ink & archive" look (web/DESIGN.md): warm paper, black ink,
/// and seal red for the brand and controls only. Data and flags are ink, never red/green.
enum Ink {
    static let paper = dynamic(0xF3EEE3, 0x16130F)
    static let paper2 = dynamic(0xE8E0CF, 0x2A251E)
    static let paper3 = dynamic(0xFBF9F4, 0x201C16)
    static let rule = dynamic(0xD3C8B2, 0x3D362C)
    static let ink = dynamic(0x1A1612, 0xF3EEE3)
    static let ink2 = dynamic(0x463F35, 0xD9D0BD)
    static let ink3 = dynamic(0x685E50, 0xA89D8A)
    static let seal = dynamic(0xB3301C, 0xE0573F)

    private static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
}

private extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

/// The site's kicker: a small seal square, then an uppercase mono label.
struct Kicker: View {
    let text: String
    var body: some View {
        HStack(spacing: 6) {
            Rectangle().fill(Ink.seal).frame(width: 7, height: 7)
            Text(text.uppercased()).font(.caption2.monospaced().weight(.medium)).tracking(0.8)
                .foregroundStyle(Ink.ink3)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The wordmark: "Freedom" sits on an ink bar that has slipped below the word.
struct Wordmark: View {
    var size: CGFloat = 28
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: size * 0.25) {
            Text("AI")
            Text("Freedom")
                .background(alignment: .bottom) {
                    Rectangle().fill(Ink.ink).frame(height: size * 0.2).offset(y: size * 0.16)
                }
            Text("Guard")
        }
        .font(.system(size: size, weight: .semibold, design: .serif))
        .foregroundStyle(Ink.ink)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("AI Freedom Guard")
    }
}

/// A source flag as a square-cornered ink stamp, e.g. STATE-RUN MEDIA.
struct FlagStamp: View {
    let text: String
    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 10, weight: .medium, design: .monospaced)).tracking(0.6)
            .foregroundStyle(Ink.ink)
            .padding(.horizontal, 5).padding(.vertical, 2)
            .overlay(Rectangle().stroke(Ink.ink, lineWidth: 1))
            .fixedSize()
    }
}

/// One square per source, like the site's ledger: solid ink for a listed outlet, hollow for the rest.
struct SourceLedger: View {
    let flagged: Int
    let total: Int
    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<total, id: \.self) { i in
                Rectangle()
                    .fill(i < flagged ? Ink.ink : Ink.paper3)
                    .overlay(Rectangle().strokeBorder(Ink.ink, lineWidth: 1))
                    .frame(width: 8, height: 8)
            }
        }
        .accessibilityHidden(true)
    }
}

/// A plain ink meter for a probability. Never coloured: data is ink on paper.
struct InkMeter: View {
    let value: Double
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Rectangle().fill(Ink.rule)
                Rectangle().fill(Ink.ink).frame(width: g.size.width * min(max(value, 0), 1))
            }
        }
        .frame(width: 64, height: 6)
        .accessibilityHidden(true)
    }
}
