// A failed agent run, said plainly: what went wrong, what to do, and the CLI's own words to copy.

import { useState, type ReactNode } from 'react'
import { Check, Copy, TriangleAlert } from 'lucide-react'
import type { Failure } from '@shared/types'
import { Button } from '@/components/ui/button'

export function FailureNote({ failure, action }: { failure: Failure; action?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(failure.detail)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // clipboard refused: the text is still there to select by hand
    }
  }
  return (
    <div role="alert" className="mt-4 grid gap-2 rounded-xl border-[1.5px] border-destructive/40 bg-[#ffe9e4] p-3 text-sm text-[#3a120d]">
      <div className="flex flex-wrap items-start gap-3">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{failure.title}</p>
          <p>{failure.hint}</p>
        </div>
        {action}
      </div>
      {failure.detail && (
        <details className="pl-7">
          <summary className="cursor-pointer text-xs font-semibold">Dettagli tecnici</summary>
          <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-card p-2 text-xs">{failure.detail}</pre>
          <Button size="sm" variant="outline" className="mt-2" onClick={copy}>
            {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
            {copied ? 'Copiati' : 'Copia i dettagli'}
          </Button>
        </details>
      )}
    </div>
  )
}
