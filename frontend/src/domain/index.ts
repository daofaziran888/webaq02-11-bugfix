import * as zone from './zone'
import * as control from './control'
import * as leveling from './leveling'
import * as traverse from './traverse'
import * as detail from './detail'
import * as sketch from './sketch'
import * as gnss from './gnss'
import * as photo from './photo'
import * as instrument from './instrument'
import * as monument from './monument'
import * as transform from './transform'
import * as boundary from './boundary'
import * as review from './review'
import * as report from './report'
import * as archive from './archive'
import * as calc from './calc'
import * as metadata from './metadata'
import * as handover from './handover'

export {
  zone,
  control,
  leveling,
  traverse,
  detail,
  sketch,
  gnss,
  photo,
  instrument,
  monument,
  transform,
  boundary,
  review,
  report,
  archive,
  calc,
  metadata,
  handover,
}

export {
  executeAllFlows,
  executeFlowsFor,
  crossModuleStats,
  ALL_FLOWS,
  flowZoneControl,
  flowControlLeveling,
  flowTraverseCalc,
  flowControlTransformFlow,
  flowBoundaryReview,
  flowGnssControl,
  flowMonumentControl,
  flowLevelingCalc,
  flowDetailSketch,
  flowHandoverZone,
} from './cross-module'
export type { CrossModuleFlow, CrossModuleOutput, FlowOutputCache } from './cross-module'

const DOMAINS = {
  zone,
  control,
  leveling,
  traverse,
  detail,
  sketch,
  gnss,
  photo,
  instrument,
  monument,
  transform,
  boundary,
  review,
  report,
  archive,
  calc,
  metadata,
  handover,
}

export function domainFor(key: string) {
  const domain = DOMAINS[key as keyof typeof DOMAINS]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}
