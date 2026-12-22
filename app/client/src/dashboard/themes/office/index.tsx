import { Building2 } from 'lucide-react'
import type { DashboardTheme } from '../../types'
import { OfficeView } from './office-view'

export const officeTheme: DashboardTheme = {
  id: 'office',
  name: 'Office',
  description:
    'Pixel office tower — projects are floors, sessions are offices, subagents sit at desks.',
  icon: Building2,
  usesSort: false,
  Component: OfficeView,
}
