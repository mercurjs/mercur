import { MeiliSearch } from 'meilisearch'

import { IndexType, MeilisearchEntity, MeilisearchSearchResult } from './types'

type ModuleOptions = {
  host: string
  apiKey: string
}

const SEARCHABLE_ATTRIBUTES = [
  'title',
  'subtitle',
  'description',
  'tags.value',
  'type.value',
  'categories.name',
  'collection.title',
  'variants.title',
  'seller.name',
  'seller.handle',
]

const FILTERABLE_ATTRIBUTES = [
  'seller.status',
  'seller.handle',
  'categories.id',
  'categories.name',
  'variants.prices.amount',
  'status',
]

const SORTABLE_ATTRIBUTES = ['title', 'variants.prices.amount']

const LIST_IDS_PAGE_SIZE = 1000

const isIndexNotFoundError = (error: unknown) =>
  (error as { cause?: { code?: string } } | null)?.cause?.code ===
  'index_not_found'

class MeilisearchModuleService {
  private client_: MeiliSearch
  private host_: string
  private productIndex_: ReturnType<MeiliSearch['index']>
  private settingsApplied_ = false

  constructor(_: unknown, options: ModuleOptions) {
    if (!options?.host || !options?.apiKey) {
      const missing = [
        !options?.host && 'MEILISEARCH_HOST',
        !options?.apiKey && 'MEILISEARCH_API_KEY',
      ]
        .filter(Boolean)
        .join(', ')
      throw new Error(
        `[meilisearch block] Missing required environment variables: ${missing}`
      )
    }
    this.host_ = options.host
    this.client_ = new MeiliSearch({
      host: options.host,
      apiKey: options.apiKey,
    })
    this.productIndex_ = this.client_.index(IndexType.PRODUCT)
  }

  getHost(): string {
    return this.host_
  }

  async getStatus(): Promise<{ documentCount: number; isHealthy: boolean }> {
    try {
      const stats = await this.productIndex_.getStats()
      return { documentCount: stats.numberOfDocuments, isHealthy: true }
    } catch {
      return { documentCount: 0, isHealthy: false }
    }
  }

  async batchUpsert(documents: MeilisearchEntity[]): Promise<void> {
    if (!documents.length) {
      return
    }
    await this.productIndex_.addDocuments(documents, { primaryKey: 'id' })
  }

  async batchDelete(ids: string[]): Promise<void> {
    if (!ids.length) {
      return
    }
    await this.productIndex_.deleteDocuments(ids)
  }

  async listAllIds(): Promise<string[]> {
    const ids: string[] = []
    let total = 0

    try {
      do {
        const page = await this.productIndex_.getDocuments<{ id: string }>({
          fields: ['id'],
          limit: LIST_IDS_PAGE_SIZE,
          offset: ids.length,
        })
        if (!page.results.length) {
          break
        }
        ids.push(...page.results.map((document) => document.id))
        total = page.total
      } while (ids.length < total)
    } catch (error: unknown) {
      // Meilisearch creates the index asynchronously, so it can still be
      // missing while the very first sync runs.
      if (!isIndexNotFoundError(error)) {
        throw error
      }
    }

    return ids
  }

  async search(
    query: string,
    options: Record<string, unknown>
  ): Promise<MeilisearchSearchResult> {
    const result = await this.productIndex_.search(query, options)

    const pagination = result as Partial<{
      totalHits: number
      page: number
      totalPages: number
      hitsPerPage: number
      estimatedTotalHits: number
    }>

    return {
      hits: (result.hits ?? []) as Array<{ id: string }>,
      totalHits: pagination.totalHits ?? pagination.estimatedTotalHits ?? 0,
      page: pagination.page ?? 0,
      totalPages: pagination.totalPages ?? 0,
      hitsPerPage: pagination.hitsPerPage ?? 0,
      processingTimeMs: result.processingTimeMs,
      query: result.query,
      facetDistribution: result.facetDistribution,
    }
  }

  async ensureSettings(): Promise<void> {
    if (this.settingsApplied_) {
      return
    }
    await this.productIndex_.updateSettings({
      searchableAttributes: SEARCHABLE_ATTRIBUTES,
      filterableAttributes: FILTERABLE_ATTRIBUTES,
      sortableAttributes: SORTABLE_ATTRIBUTES,
    })
    this.settingsApplied_ = true
  }
}

export default MeilisearchModuleService
