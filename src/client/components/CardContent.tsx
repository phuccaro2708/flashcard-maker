import { Fragment, useMemo } from 'react'
import { parseCardText, type CardNode } from '../../shared/cardText'
import { MathText } from './MathText'

/**
 * The formatted text of one side of a card. It builds React elements, never HTML from a string, so nothing in a card
 * can run. Only inline elements, because it is also used inside buttons; the parent keeps line breaks.
 */
export function CardContent({ text }: { text: string }) {
  const nodes = useMemo(() => parseCardText(text), [text])
  return <Nodes nodes={nodes} />
}

const code = 'rounded bg-page font-mono text-[0.9em] font-normal text-ink'

function Nodes({ nodes }: { nodes: CardNode[] }) {
  return nodes.map((node, i) => {
    switch (node.kind) {
      case 'text':
        return <Fragment key={i}>{node.text}</Fragment>
      case 'bold':
        // A question is bold already, so bold also has a color of its own.
        return (
          <strong key={i} className="font-extrabold text-primary">
            <Nodes nodes={node.children} />
          </strong>
        )
      case 'italic':
        return (
          <em key={i}>
            <Nodes nodes={node.children} />
          </em>
        )
      case 'math':
      case 'mathBlock':
        return <MathText key={i} text={node.text} source={node.source} block={node.kind === 'mathBlock'} />
      case 'code':
        return (
          <code key={i} className={`${code} px-1`}>
            {node.text}
          </code>
        )
      case 'codeBlock':
        // Long lines wrap: a box that scrolls sideways is hard to use by keyboard and on a phone.
        return (
          <code key={i} dir="ltr" className={`${code} my-2 block p-3 text-start`}>
            {node.text}
          </code>
        )
    }
  })
}
