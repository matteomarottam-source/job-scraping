// Types shared by the server (server/) and the React app (src/).

import type { Failure } from './failure.ts'
export type { Failure } from './failure.ts'

export const STATUSES = [
  'new', 'shortlisted', 'prepared', 'applied', 'interview', 'offer', 'rejected', 'ignored',
] as const
export type Status = (typeof STATUSES)[number]

/** Statuses shown on the Candidature page, in order. */
export const PIPELINE: Status[] = ['shortlisted', 'prepared', 'applied', 'interview', 'offer', 'rejected']

/** The ready-made roles by group, as Settings shows them (TRACK_GROUPS in src/jobhunt/prefs.py). */
export const TRACK_GROUPS = [
  { label: 'Ingegneria', tracks: ['mechanical', 'aerospace', 'biomedical', 'electronics', 'automation', 'chemical', 'civil', 'energy', 'industrial', 'engineering'] },
  { label: 'Informatica e dati', tracks: ['swe', 'it_security', 'data', 'ai_eng', 'ai_product'] },
  { label: 'Business', tracks: ['consulting', 'product', 'operations', 'finance'] },
] as const
export type Track = (typeof TRACK_GROUPS)[number]['tracks'][number]
export type Level = 'internship' | 'graduate' | 'unknown'
export type Tier = 'A' | 'B' | 'C' | 'IT' | '?'

export interface JobSummary {
  id: number
  title: string
  company: string
  score: number
  level: Level
  track: string // a Track, or the id of one of the user's own roles (r1, r2…)
  tier: Tier
  countries: string[]
  location: string
  postedAt: string | null
  firstSeen: string
  statusAt: string | null   // last status change
  status: Status
  flags: string[]
  source: string
  sector: string            // industry (src/jobhunt/jobs/sectors.py): sports, finance, health, other...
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
  agent: AgentInfo
  profileReady: boolean      // a master profile exists: packages can be prepared
  passions: string[]         // the sectors the user loves (Settings)
  top: JobSummary[]
}

export type AgentId = 'claude' | 'codex' | 'gemini'

export interface AgentInfo {
  id: AgentId
  label: string              // "Claude Code"
  short: string              // "Claude", for sentences
  installed: boolean
  install: string            // how to install it
}

/** HOME/settings.json, every field filled in (src/jobhunt/prefs.py). */
/** A role written for this user (prefs.CustomRole): any job, not only the tracks. */
export interface CustomRole {
  id: string
  label: string
  words: string[]    // title words, in every useful language
  exclude: string[]  // title words that mean another job
}

/** A town or area where the user wants to work; `words` are the towns that count as the same place. */
export interface Place {
  name: string
  words: string[]
  radius_km: number
  country: string
}

export type LevelPref = 'internship' | 'graduate' | 'experienced'

export type CvLanguage = 'auto' | 'it' | 'en'

export interface Prefs {
  agent: AgentId
  roles: string[]          // Track keys and CustomRole ids, first = most points
  custom_roles: CustomRole[]
  levels: LevelPref[]
  experience_years: number
  contracts: string[]      // permanent, fixed_term, freelance, apprenticeship; empty = any
  hours: string[]          // full_time, part_time; empty = any
  nights_ok: boolean
  places: Place[]          // set = only offers in these places (or remote, if remote_ok)
  remote_ok: boolean
  countries: { first: string[]; favorites: string[]; home: string }  // where to look, a few favourites, home
  languages: string[]
  cv_language: CvLanguage  // auto: Italian for a posting in Italian, else English
  sectors: { love: string[]; like: string[] }
  skills: string[]
  start_year: number
  duration_months: number
  enrolled: boolean
  search: { terms: string[] }
}

export interface SettingsData {
  prefs: Prefs
  savedByUser: boolean
  agents: AgentInfo[]
  tracks: Record<string, string>      // key -> Italian label
  languages: Record<string, string>   // ISO code -> English name
  home: string
}

export interface ProfileQuestion {
  id: string
  question: string
  hint: string
}

export interface ProfileState {
  hasMaster: boolean
  cvFile: string | null
  questions: ProfileQuestion[]
  answered: number
  running: boolean
  lastFailed: boolean
  failure: Failure | null // why the last round failed, when it did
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
  kind: 'collect' | 'tailor' | 'onboard' | 'rescore'
  label: string
  jobId: number | null
  status: 'running' | 'done' | 'failed'
  started: number
  finished: number | null
  last: string
  log?: string[]
  failure?: Failure // failed agent runs only
}

/** Claude prepares one package at a time; the rest wait in this queue. */
export interface TailorQueue {
  running: number | null // job id being prepared now
  queue: number[] // job ids waiting, in order
  unprepared: number // offers in "Da preparare" with no package that are not queued
}

export interface SectorCount {
  sector: string
  count: number
}
