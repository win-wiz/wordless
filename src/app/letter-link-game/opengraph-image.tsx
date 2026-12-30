import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "Letter Links - Connect letters to complete the crossword";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function LetterLinkOpenGraphImage() {
  const tiles = [
    ["L", "I", "N", "K"],
    ["", "W", "", "E"],
    ["W", "O", "R", "D"],
  ];

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          backgroundColor: "#f5f0ea",
          padding: "64px 76px",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", maxWidth: 690 }}>
          <div style={{ display: "flex", fontSize: 26, fontWeight: 700, color: "#7c3aed", letterSpacing: 3, textTransform: "uppercase" }}>
            Daily Theme · Unlimited Practice
          </div>
          <div style={{ display: "flex", fontSize: 96, fontWeight: 900, color: "#1c1917", letterSpacing: -3, marginTop: 18 }}>
            Letter Links
          </div>
          <div style={{ display: "flex", fontSize: 36, color: "#44403c", marginTop: 20, lineHeight: 1.25 }}>
            Connect letters to complete the crossword.
          </div>
          <div style={{ display: "flex", marginTop: 36, gap: 16 }}>
            <div style={{ display: "flex", backgroundColor: "#8b5cf6", color: "#ffffff", borderRadius: 999, padding: "14px 28px", fontSize: 24, fontWeight: 700 }}>
              Free to play
            </div>
            <div style={{ display: "flex", backgroundColor: "#ffffff", color: "#57534e", borderRadius: 999, padding: "14px 28px", fontSize: 24, fontWeight: 600, border: "2px solid #e7e5e4" }}>
              3 free hints per puzzle
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {tiles.map((row, rowIndex) => (
            <div key={rowIndex} style={{ display: "flex", gap: 12 }}>
              {row.map((letter, colIndex) => (
                <div
                  key={colIndex}
                  style={{
                    width: 82,
                    height: 82,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 16,
                    fontSize: 40,
                    fontWeight: 800,
                    backgroundColor: letter ? (rowIndex === 2 ? "#10b981" : "#8b5cf6") : "transparent",
                    color: letter ? "#ffffff" : "transparent",
                    border: letter ? "none" : "2px dashed #d6d3d1",
                  }}
                >
                  {letter || "."}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size },
  );
}
