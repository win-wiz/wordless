import type { ReactNode } from "react";

type RuleItemProps = {
  icon: string;
  title: string;
  description: ReactNode;
};

function RuleItem({ icon, title, description }: RuleItemProps) {
  return (
    <div className="group flex items-start gap-6">
      <div className="flex h-14 w-14 flex-none items-center justify-center rounded-full bg-amber-100">
        <span className="text-2xl" aria-hidden="true">{icon}</span>
      </div>
      <div className="flex-1 pt-2">
        <h3 className="mb-2 text-xl font-semibold text-stone-800">{title}</h3>
        <div className="text-stone-600">{description}</div>
      </div>
    </div>
  );
}

export default function LetterLinkRules() {
  return (
    <section className="w-full px-4 pb-16">
      <div className="mx-auto grid max-w-4xl gap-12 md:grid-cols-2">
        <RuleItem
          icon="🧩"
          title="Every target word belongs on the board"
          description="Crossed letters appear in every word that shares the space. Fill all target words to complete the puzzle — bonus words are fun extras, never a requirement to win."
        />
        <RuleItem
          icon="🔗"
          title="Link each letter node once"
          description="Drag across the wheel without reusing a letter circle. Dragging back to the previous circle undoes your last step, and releasing submits the word."
        />
        <RuleItem
          icon="✨"
          title="Bonus words, just for the fun of it"
          description="Words from this puzzle’s bonus list add to your bonus count and appear in your completion stats. They are never required to finish a puzzle, and repeats never count twice."
        />
        <RuleItem
          icon="💡"
          title="Three free hints per puzzle"
          description="Every puzzle gives you 3 free hints shared by both buttons. Hint reveals one random hidden space; Letter reveals all remaining hidden spaces for a letter you pick. Each board keeps its own remaining hints, and a fresh board or replay starts with all 3 again."
        />
      </div>
    </section>
  );
}
