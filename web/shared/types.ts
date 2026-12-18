// Types shared by the server (server/) and the React app (src/).

export const STATUSES = [
  'new', 'shortlisted', 'prepared', 'applied', 'interview', 'offer', 'rejected', 'ignored',
] as const
export type Status = (typeof STATUSES)[number]

/** Statuses shown on the Candidature page, in order. */
export const PIPELINE: Status[] = ['shortlisted', 'prepared', 'applied', 'interview', 'offer', 'rejected']

export type Track = 'ai_eng' | 'ai_product' | 'data' | 'product' | 'swe'
export type Level = 'internship' | 'graduate' | 'unknown'
export type Tier = 'A' | 'B' | 'C' | 'IT' | '?'

export interface JobSummary {
  id: number
  title: string
  company: string
  score: number
  level: Level
  track: Track
  tier: Tier
  countries: string[]
  location: string
  postedAt: string | null
  firstSeen: string
  statusAt: string | null   // last status change
  status: Status
  flags: string[]
  source: string
  active: boolean
  hasDescription: boolean
  hasPackage: boolean
}

export interface PackageFiles {
  cv?: string
  letter?: string
  report?: string
  answers?: string
  outreach?: string
}

export interface JobDetail extends JobSummary {
  url: string
  applyUrl: string
  locations: string[]
  description: string
  reasons: string[]
  notes: string
  department: string
  category: string
  package: { dir: string | null; files: PackageFiles }
  events: { status: Status; at: string }[]
  tailoring: boolean
}

export interface Run {
  id: number
  started: string
  finished: string | null
  fetched: number
  kept: number
  new: number
}

export interface Overview {
  byStatus: Record<Status, number>
  appliedWeek: number
  weeklyTarget: [number, number]
  newTop: number
  lastRun: Run | null
  claude: boolean
  top: JobSummary[]
}

export interface JobList {
  total: number
  items: JobSummary[]
}

export interface Section {
  title: string
  text: string
  note: string
}

export interface PackageText {
  name: string
  markdown: string
  sections: Section[]
}

export interface PublicTask {
  id: string
  kind: 'collect' | 'tailor'
  label: string
  jobId: number | null
  status: 'running' | 'done' | 'failed'
  started: number
  finished: number | null
  last: string
  log?: string[]
}
