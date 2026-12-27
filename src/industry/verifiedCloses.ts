import closes from './closes.json'
import { isHistoricalQuote } from '../utils/researchPrices'

// Original filed-history observations plus the two independently sourced historical closes.
export const verifiedCloses = closes.quotes.filter(isHistoricalQuote)
