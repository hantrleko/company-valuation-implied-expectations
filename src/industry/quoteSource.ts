// JPMorgan Chase and JPMorgan Financial co-filed this AMD pricing supplement.
// Link to the accessible finance subsidiary copy of the identical accession.
// Keep imported quotes, stored snapshots, and the signed-off price tape unchanged.
export function quoteSource(url:string) {
  return url==='https://www.sec.gov/Archives/edgar/data/19617/000121390025018660/ea0232631-01_424b2.htm'
    ? 'https://www.sec.gov/Archives/edgar/data/1665650/000121390025018660/ea0232631-01_424b2.htm'
    : url
}
