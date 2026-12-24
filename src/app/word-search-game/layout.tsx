import { type Metadata } from "next";

export const metadata: Metadata = {
  title: "Word Search Game - Play Daily Word Search Online Free | Wordless",
  description:
    "Play Word Search online for free — three daily boards (Easy 10×10, Medium 12×12, Hard 14×14) plus unlimited practice. Drag straight lines, track your time, and keep your streak.",
  keywords:
    "word search game, play word search online, daily word search puzzle, word search online free, word find game, word search unlimited",
  creator: "Wordless Game Team",
  publisher: "Wordless Game",
  robots: "index, follow",
  openGraph: {
    title: "Word Search Game - Play Daily Word Search Online Free | Wordless",
    description:
      "Play Word Search online for free — three daily boards (Easy 10×10, Medium 12×12, Hard 14×14) plus unlimited practice. Drag straight lines, track your time, and keep your streak.",
    type: "website",
    siteName: "Wordless Game",
  },
};

export default function WordSearchGameLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
