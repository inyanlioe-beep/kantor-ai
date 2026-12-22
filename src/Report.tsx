import type { ResearchReport } from './agent-types';

export function Report({ report }: { report: ResearchReport }) {
  return <>
    {report.jenis === 'draf' && <p className="ko-research-hint">Draf berdasarkan bahan yang diberikan.</p>}
    {report.kecukupan && <div className="ko-evidence" data-limited={report.kecukupan.status === 'terbatas' || undefined}>
      <b>{report.kecukupan.status === 'terbatas' ? 'Bukti terbatas' : 'Bukti memenuhi cakupan'}</b>
      {report.kecukupan.kekurangan.length > 0 && <ul>{report.kecukupan.kekurangan.map((gap, i) => <li key={i}>{gap}</li>)}</ul>}
    </div>}
    <p>{report.ringkasan}</p>{report.temuan.length > 0 && <h4>{report.jenis === 'draf' ? 'Hasil tugas' : 'Temuan'}</h4>}
    <ol>{report.temuan.map((item, i) => <li key={i}>{item.uraian}{' '}
      {item.jenisBukti && <small className="ko-evidence-kind">{item.jenisBukti === 'fakta' ? 'Fakta dari sumber' : item.jenisBukti === 'hipotesis' ? 'Hipotesis' : 'Draf'}</small>}
      {item.sumber.map((index) => report.sumber[index] && <a key={index} href={report.sumber[index]!.url} target="_blank" rel="noopener noreferrer" title={report.sumber[index]!.judul}>[{index + 1}] </a>)}
    </li>)}</ol>
    {report.rekomendasi.length > 0 && <><h4>Langkah berikutnya</h4><ul>{report.rekomendasi.map((text, i) => <li key={i}>{text}</li>)}</ul></>}
    {report.sumber.length > 0 && <><h4>Sumber</h4><ol>{report.sumber.map((source) => <li key={source.url}>
      <a href={source.url} target="_blank" rel="noopener noreferrer">{source.judul}</a>
      {source.bahan && <small className="ko-source-material">{source.bahan === 'halaman' ? 'Isi halaman diambil' : 'Cuplikan pencarian'}{source.terpotong ? ' · teks dibatasi' : ''}</small>}
    </li>)}</ol></>}
    {report.riset && <details className="ko-history"><summary>Penelusuran: {report.riset.searches.length} pencarian · {report.riset.pagesRead} halaman dibaca</summary>
      <ol>{report.riset.searches.map((search, i) => <li key={i}>{search.query}<small className="ko-source-material">{search.results} hasil sesuai domain{search.domains.length ? ` · ${search.domains.join(', ')}` : ''}</small></li>)}</ol>
    </details>}
  </>;
}
