import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router'
import { Failure } from './components/ui'
import { BackupPage } from './routes/Backup'
import { DeckPage } from './routes/Deck'
import { Home } from './routes/Home'
import { ImportPage } from './routes/Import'
import { NotFound } from './routes/NotFound'
import { PrivacyPage } from './routes/Privacy'
import { PracticePage, ReviewPage } from './routes/Review'
import { SearchPage } from './routes/Search'

const rootRoute = createRootRoute({
  component: Outlet,
  notFoundComponent: NotFound,
})

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: Home,
})

const backupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/backup',
  component: BackupPage,
})

const privacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/privacy',
  component: PrivacyPage,
})

const searchRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/search',
  component: SearchPage,
})

const deckRoute =createRoute({
  getParentRoute: () => rootRoute,
  path: '/decks/$deckId',
  component: DeckPage,
})

const importRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/decks/$deckId/import',
  component: ImportPage,
})

const reviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/decks/$deckId/review',
  component: ReviewPage,
})

const practiceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/decks/$deckId/practice',
  component: PracticePage,
})

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    homeRoute,
    backupRoute,
    privacyRoute,
    searchRoute,
    deckRoute,
    importRoute,
    reviewRoute,
    practiceRoute,
  ]),
  defaultErrorComponent: Failure,
  scrollRestoration: true,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
