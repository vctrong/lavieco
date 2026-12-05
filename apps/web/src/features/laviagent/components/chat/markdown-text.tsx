import { Fragment, memo } from "react";

import { parseMiniMarkdown, type Block, type Inline } from "../../utils/mini-markdown";

function InlineText({ parts }: { parts: Inline[] }) {
  return parts.map((part, index) =>
    part.bold ? (
      <strong key={index} className="font-semibold text-deep-blue">
        {part.text}
      </strong>
    ) : (
      <Fragment key={index}>{part.text}</Fragment>
    ),
  );
}

/** The streaming caret: blinks without reduced motion, a still bar otherwise. */
function Caret() {
  return (
    <span
      aria-hidden="true"
      className="ml-0.5 inline-block h-[1.1em] w-0.5 translate-y-[0.2em] rounded-full bg-emerald-brand motion-safe:animate-pulse"
    />
  );
}

type BlockViewProps = { block: Block; caret: boolean };

function BlockViewInner({ block, caret }: BlockViewProps) {
  if (block.type === "list") {
    const List = block.ordered ? "ol" : "ul";
    return (
      <List
        className={
          block.ordered
            ? "list-decimal space-y-1 pl-5 marker:font-semibold marker:text-emerald-ink"
            : "list-disc space-y-1 pl-5 marker:text-emerald-brand"
        }
      >
        {block.items.map((item, itemIndex) => (
          <li key={itemIndex}>
            <InlineText parts={item} />
            {caret && itemIndex === block.items.length - 1 ? <Caret /> : null}
          </li>
        ))}
      </List>
    );
  }
  return (
    <p>
      {block.lines.map((line, lineIndex) => (
        <Fragment key={lineIndex}>
          {lineIndex > 0 ? <br /> : null}
          <InlineText parts={line} />
        </Fragment>
      ))}
      {caret ? <Caret /> : null}
    </p>
  );
}

/**
 * A block re-renders only when its own content changes: while an answer streams, only
 * the last block grows, the finished ones above it stay as they are.
 */
const BlockView = memo(
  BlockViewInner,
  (previous, next) =>
    previous.caret === next.caret && JSON.stringify(previous.block) === JSON.stringify(next.block),
);

/** Renders the model's small markdown as React elements (never as an HTML string). */
export function MarkdownText({ text, caret = false }: { text: string; caret?: boolean }) {
  const blocks = parseMiniMarkdown(text);
  return (
    <div className="space-y-2.5">
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} caret={caret && index === blocks.length - 1} />
      ))}
    </div>
  );
}
