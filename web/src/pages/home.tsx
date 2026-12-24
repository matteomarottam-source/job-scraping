import { ArrowRight, FileCheck2, FileUp, Heart, ListChecks, Send, Sparkles, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { CollectButton, DataUpdated } from '@/components/collect-button'
import { JobRow } from '@/components/job-row'
import { Page, PageHeader, SectionTitle } from '@/components/page'
import { SectorGrid } from '@/components/sectors'
import { useMove } from '@/lib/actions'
import { useJobs, useOverview, usePassions } from '@/lib/api'
import { greeting, passionsTitle } from '@/lib/format'
import { WEB } from '@/lib/mode'

export function HomePage() {
  const { data, isLoading } = useOverview()
  const move = useMove()
  const day = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })
  const today = day.charAt(0).toUpperCase() + day.slice(1)

  if (isLoading || !data) {
    return (
      <Page>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="mt-8 h-36 w-full" />
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}
        </div>
      </Page>
    )
  }

  const [target, stretch] = data.weeklyTarget
  const done = data.appliedWeek
  const left = Math.max(0, target - done)
  const s = data.byStatus

  const steps = [
    {
      n: 1, icon: ListChecks, title: 'Valuta le offerte', count: data.newTop,
      text: data.newTop === 1 ? 'nuova offerta molto compatibile' : 'nuove offerte molto compatibili',
      hint: 'Scegli quelle che ti interessano: bastano pochi secondi l’una.',
      to: '/offerte', cta: 'Inizia a valutare',
    },
    ...(WEB
      ? [
          // web version, no packages yet: choose, apply on the company's site, follow the answers
          {
            n: 2, icon: Send, title: 'Candidati', count: s.shortlisted,
            text: s.shortlisted === 1 ? 'offerta scelta' : 'offerte scelte',
            hint: 'Candidati sul sito dell’azienda con il tuo CV, poi segna come inviata.',
            to: '/candidature?fase=shortlisted', cta: 'Candidati',
          },
          {
            n: 3, icon: ListChecks, title: 'Segui le risposte', count: s.applied,
            text: s.applied === 1 ? 'candidatura inviata' : 'candidature inviate',
            hint: 'Aggiorna quando l’azienda risponde.',
            to: '/candidature?fase=applied', cta: 'Vedi le inviate',
          },
        ]
      : [
          {
            n: 2, icon: Sparkles, title: 'Prepara i pacchetti', count: s.shortlisted,
            text: s.shortlisted === 1 ? 'offerta da preparare' : 'offerte da preparare',
            hint: `${data.agent.short} scrive CV, lettera e risposte su misura.`,
            to: '/candidature?fase=shortlisted', cta: 'Prepara',
          },
          {
            n: 3, icon: Send, title: 'Invia', count: s.prepared,
            text: s.prepared === 1 ? 'pacchetto pronto' : 'pacchetti pronti',
            hint: 'Rileggi, candidati sul sito e segna come inviata.',
            to: '/candidature?fase=prepared', cta: 'Rivedi e invia',
          },
        ]),
  ]
  const next = steps.find((st) => st.count > 0)?.n ?? 1

  return (
    <Page>
      <PageHeader
        title={greeting()}
        description={today}
        actions={WEB ? <DataUpdated /> : <CollectButton />}
      />

      {!WEB && <SetupCard profileReady={data.profileReady} agent={data.agent} />}

      <Card className="overflow-hidden">
        <CardContent className="flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:p-8">
          <div className="flex-1">
            <p className="text-sm font-medium text-muted-foreground">Obiettivo della settimana</p>
            <p className="mt-2 font-heading text-5xl font-bold tracking-tight">
              <span className="tabular">{done}</span>
              <span className="text-muted-foreground"> / {target} candidature</span>
            </p>
            <Progress value={Math.min(100, (done / target) * 100)} className="mt-4 h-3.5" />
            <p className="mt-3 text-sm text-muted-foreground">
              {left > 0
                ? `Ne mancano ${left}. Il ritmo giusto è 3 al giorno, con un massimo di ${stretch} a settimana.`
                : 'Obiettivo raggiunto: ottimo lavoro! Ora segui le risposte in Candidature.'}
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3 sm:w-72">
            <Stat label="Inviate" value={s.applied} />
            <Stat label="Colloqui" value={s.interview} />
            <Stat label="Proposte" value={s.offer} />
          </div>
        </CardContent>
      </Card>

      <div className="mt-10">
        <SectionTitle>Cosa fare adesso</SectionTitle>
        <ol className="grid gap-4 md:grid-cols-3">
          {steps.map((st) => (
            <li key={st.n}>
              <Card
                data-next={st.n === next || undefined}
                className="h-full data-[next]:bg-primary/25"
              >
                <CardContent className="flex h-full flex-col p-5">
                  <div className="flex items-center gap-3">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-sky text-ink brut-sm">
                      <st.icon className="size-4.5" />
                    </span>
                    <span className="text-sm font-semibold">
                      {st.n}. {st.title}
                    </span>
                  </div>
                  <p className="mt-4 flex items-baseline gap-2">
                    <span className="tabular font-heading text-4xl font-bold">{st.count}</span>
                    <span className="text-sm text-muted-foreground">{st.text}</span>
                  </p>
                  <p className="mt-1 flex-1 text-sm text-muted-foreground">{st.hint}</p>
                  <Button asChild className="mt-4 w-full" size="lg" variant={st.n === next ? 'default' : 'outline'}>
                    <Link to={st.to}>
                      {st.cta}
                      <ArrowRight data-icon="inline-end" />
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-10">
        <SectionTitle
          action={
            <Button asChild variant="ghost" size="sm">
              <Link to="/offerte">
                Tutte le offerte <ArrowRight data-icon="inline-end" />
              </Link>
            </Button>
          }
        >
          Esplora per settore
        </SectionTitle>
        <SectorGrid />
      </div>

      <div className="mt-10">
        <SectionTitle
          action={
            <Button asChild variant="ghost" size="sm">
              <Link to="/offerte">
                Vedi tutte <ArrowRight data-icon="inline-end" />
              </Link>
            </Button>
          }
        >
          Le migliori offerte nuove
        </SectionTitle>
        {data.top.length ? (
          <Card className="py-0">
            <ul className="divide-y">
              {data.top.map((job) => (
                <JobRow key={job.id} job={job} onInterested={() => move(job, 'shortlisted')} onDiscard={() => move(job, 'ignored')} />
              ))}
            </ul>
          </Card>
        ) : (
          <Card>
            <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
              <FileCheck2 className="size-8 text-muted-foreground" />
              <p className="font-medium">Hai valutato tutte le offerte nuove</p>
              <p className="text-sm text-muted-foreground">
                {WEB ? 'Le nuove offerte arrivano ogni notte: torna domani.' : 'Cerca nuove offerte: le aziende ne pubblicano ogni giorno.'}
              </p>
              {!WEB && <CollectButton variant="default" />}
            </CardContent>
          </Card>
        )}
      </div>

      <PassionOffers />
    </Page>
  )
}

/** The best new offers in the sectors the user loves, which would otherwise drown among the others. */
function PassionOffers() {
  const { data } = useJobs({ status: 'new', sector: 'passioni', limit: 3 })
  const passions = usePassions()
  const move = useMove()
  if (!data?.total) return null
  return (
    <div className="mt-10">
      <SectionTitle
        action={
          <Button asChild variant="ghost" size="sm">
            <Link to="/offerte?settore=passioni">
              Vedi tutte ({data.total}) <ArrowRight data-icon="inline-end" />
            </Link>
          </Button>
        }
      >
        <span className="inline-flex items-center gap-2">
          <Heart className="size-4 fill-[#ff6b8b] text-[#ff6b8b]" aria-hidden /> {passionsTitle(passions)}
        </span>
      </SectionTitle>
      <Card className="py-0">
        <ul className="divide-y">
          {data.items.map((job) => (
            <JobRow key={job.id} job={job} onInterested={() => move(job, 'shortlisted')} onDiscard={() => move(job, 'ignored')} />
          ))}
        </ul>
      </Card>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl bg-muted p-3 text-center">
      <p className="tabular font-heading text-3xl font-bold">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  )
}

/** First run: no profile yet, or the chosen agent CLI is missing. Points to Settings. */
function SetupCard({ profileReady, agent }: { profileReady: boolean; agent: { label: string; installed: boolean } }) {
  if (profileReady && agent.installed) return null
  const first = !profileReady
  return (
    <Card className="mb-6 bg-peach">
      <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-card text-ink brut-sm [&_svg]:size-6">
          {first ? <FileUp /> : <TriangleAlert />}
        </span>
        <div className="flex-1">
          <p className="font-heading text-xl font-bold">
            {first ? 'Benvenuto! Per iniziare, carica il tuo CV' : `${agent.label} non è installato`}
          </p>
          <p className="mt-1 text-sm">
            {first
              ? 'Dal CV costruisco il tuo profilo, poi ti faccio qualche domanda per completarlo. Servono pochi minuti.'
              : 'Senza un agente AI non posso preparare i pacchetti. Installalo, oppure scegline un altro in Impostazioni.'}
          </p>
        </div>
        <Button asChild size="xl">
          <Link to="/impostazioni">
            {first ? 'Carica il CV' : 'Apri Impostazioni'} <ArrowRight data-icon="inline-end" />
          </Link>
        </Button>
      </CardContent>
    </Card>
  )
}
