import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { freeName } from '@/lib/names'
import { useRef, type KeyboardEvent } from 'react'
import { CharInfo, SectionInfo } from '@/components/library/detail'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useLibrary } from '@/store/library'
import { cardClash, cardKindLabel, closeCardImport, importPendingCard, useCardImport } from '@/store/template-card'

export function TemplateCardImport() {
  useTranslation()
  const { pending, open } = useCardImport()
  return (
    <Dialog open={open && !!pending} onOpenChange={(o) => !o && closeCardImport()}>
      {pending && <CardDialog />}
    </Dialog>
  )
}

function CardDialog() {
  useTranslation()
  const pending = useCardImport((s) => s.pending)!
  const contentRef = useRef<HTMLDivElement>(null)
  const { card, file, url } = pending
  const label = cardKindLabel(card.kind)
  const clash = useLibrary((lib) => cardClash(card, lib))
  const free = useLibrary((lib) => freeName(card.template.name, (card.kind === 'character' ? lib.characterTemplates : lib.sectionTemplates).map((t) => t.name)))
  const hint = clash === 'same' ? tr('library.templateCardImport.anIdenticalIsAlreadyInTheTemplate', { v0: label.toLowerCase() }) : clash === 'name' ? tr('library.templateCardImport.aWithThisNameIsAlreadyIn', { v0: label.toLowerCase(), v1: free }) : ''
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    if ((e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    void importPendingCard()
  }
  return (
    <DialogContent
      ref={contentRef}
      className="grid max-h-[calc(100dvh-64px)] w-[640px] max-w-[calc(100%-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-xl bg-work p-0 text-ink-1 shadow-(--shadow-pop) ring-line sm:max-w-[calc(100%-2rem)]"
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        contentRef.current?.focus()
      }}
      onKeyDown={onKeyDown}
      data-testid="card-import"
      data-kind={card.kind}
    >
      <header className="flex items-center gap-2.5 py-3 pr-11 pl-4">
        <DialogTitle className="shrink-0 text-[13px] font-semibold">{tr('library.templateCardImport.import', { v0: label.toLowerCase() })}</DialogTitle>
        <Tip label={file.name}>
          <span className="min-w-0 truncate text-[12px] text-ink-2">{file.name}</span>
        </Tip>
        <DialogDescription className="sr-only">{tr('library.templateCardImport.addToTheTemplateLibraryAfterConfirmation')}</DialogDescription>
      </header>
      <ScrollArea className="min-h-0">
        <div className="flex items-start gap-4 px-4 pb-2">
          <img src={url} alt="" className="w-[180px] shrink-0 rounded-md border border-line" draggable={false} data-testid="card-import-image" />
          <div className="flex min-w-0 flex-1 flex-col gap-3" data-testid="card-import-body">
            {card.kind === 'character' ? <CharInfo t={{ ...card.template, id: 'card', createdAt: 0 }} image={false} /> : <SectionInfo t={{ ...card.template, id: 'card', createdAt: 0 }} image={false} />}
          </div>
        </div>
      </ScrollArea>
      <footer className="flex items-center gap-2.5 py-2.5 pr-3.5 pl-4">
        <span className="min-w-0 flex-1 truncate text-[12px] text-ink-2" data-testid="card-import-hint">
          {hint}
        </span>
        <Button variant="outline" size="lg" onClick={closeCardImport}>{tr('library.templateCardImport.cancel')}</Button>
        <Button size="lg" className="px-3 font-semibold" disabled={clash === 'same'} onClick={() => void importPendingCard()} data-testid="card-import-submit">{tr('library.templateCardImport.import2')}<span className="font-mono text-[11px] opacity-60">↵</span>
        </Button>
      </footer>
    </DialogContent>
  )
}
