/**
 * Vue Router Configuration
 * Maps route paths to views for single-page navigation.
 */
import AbsenceView from '../views/AbsenceView.vue'
import DocumentView from '../views/DocumentView.vue'
import ReferenceView from '../views/ReferenceView.vue'
import InstructionView from '../views/InstructionView.vue'

export const routes = [
  {
    path: '/',
    name: 'home',
    component: AbsenceView,
  },
  {
    path: '/documents',
    name: 'documents',
    component: DocumentView,
  },
  {
    path: '/reference',
    name: 'reference',
    component: ReferenceView,
  },
  {
    path: '/instruction',
    name: 'instruction',
    component: InstructionView,
  },
  {
    path: '/guide',
    redirect: '/instruction',
  },
  {
    path: '/info',
    redirect: '/reference',
  },
]
