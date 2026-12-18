import { asValue } from '@medusajs/framework/awilix'
import {
  ContainerRegistrationKeys,
  Modules,
  createMedusaContainer,
} from '@medusajs/framework/utils'

import { MEILISEARCH_MODULE } from '../modules/meilisearch'
import { MeilisearchEvents } from '../modules/meilisearch/types'
import { syncMeilisearchWorkflow } from '../workflows/meilisearch/workflows/sync-meilisearch'

jest.mock('meilisearch', () => ({ MeiliSearch: jest.fn() }))

type Product = { id: string; status: string }

function makeContainer(products: Product[], indexedIds: string[]) {
  const meilisearch = {
    ensureSettings: jest.fn().mockResolvedValue(undefined),
    listAllIds: jest.fn().mockResolvedValue(indexedIds),
    batchDelete: jest.fn().mockResolvedValue(undefined),
  }
  const eventBus = {
    emit: jest.fn().mockResolvedValue(undefined),
    releaseGroupedEvents: jest.fn().mockResolvedValue(undefined),
  }
  const query = { graph: jest.fn().mockResolvedValue({ data: products }) }

  const container = createMedusaContainer()
  container.register({
    [ContainerRegistrationKeys.QUERY]: asValue(query),
    [Modules.EVENT_BUS]: asValue(eventBus),
    [MEILISEARCH_MODULE]: asValue(meilisearch),
  })

  return { container, meilisearch, eventBus, query }
}

describe('syncMeilisearchWorkflow', () => {
  it('removes documents whose product no longer exists', async () => {
    const { container, meilisearch, eventBus } = makeContainer(
      [{ id: 'prod_live', status: 'published' }],
      ['prod_live', 'prod_gone_1', 'prod_gone_2']
    )

    await syncMeilisearchWorkflow(container).run()

    expect(meilisearch.batchDelete).toHaveBeenCalledTimes(1)
    expect(meilisearch.batchDelete).toHaveBeenCalledWith([
      'prod_gone_1',
      'prod_gone_2',
    ])
    expect(eventBus.emit).toHaveBeenCalledWith({
      name: MeilisearchEvents.PRODUCTS_CHANGED,
      data: { ids: ['prod_live'] },
    })
  })

  it('removes unpublished products and orphans together, once each', async () => {
    const { container, meilisearch } = makeContainer(
      [
        { id: 'prod_live', status: 'published' },
        { id: 'prod_draft', status: 'draft' },
      ],
      ['prod_live', 'prod_draft', 'prod_gone']
    )

    await syncMeilisearchWorkflow(container).run()

    expect(meilisearch.batchDelete).toHaveBeenCalledTimes(1)
    expect(meilisearch.batchDelete).toHaveBeenCalledWith([
      'prod_draft',
      'prod_gone',
    ])
  })

  it('empties the index when the catalogue is empty', async () => {
    const { container, meilisearch, eventBus } = makeContainer([], ['prod_gone'])

    await syncMeilisearchWorkflow(container).run()

    expect(meilisearch.batchDelete).toHaveBeenCalledWith(['prod_gone'])
    expect(eventBus.emit).not.toHaveBeenCalled()
  })

  it('deletes nothing when index and catalogue agree', async () => {
    const { container, meilisearch } = makeContainer(
      [{ id: 'prod_live', status: 'published' }],
      ['prod_live']
    )

    await syncMeilisearchWorkflow(container).run()

    expect(meilisearch.batchDelete).not.toHaveBeenCalled()
  })

  it('lists the index before reading products', async () => {
    const { container, meilisearch, query } = makeContainer([], [])

    await syncMeilisearchWorkflow(container).run()

    expect(meilisearch.listAllIds.mock.invocationCallOrder[0]).toBeLessThan(
      query.graph.mock.invocationCallOrder[0]
    )
  })
})
