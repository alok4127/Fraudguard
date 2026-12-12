import {useState} from 'react'
import {Feed, Panel, Table, Tiles} from './ui'
import {fmt, pct, type Evaluation, type Metrics} from './data'

const measures = [
  {key: 'precision', label: 'Precision'},
  {key: 'recall', label: 'Recall'},
  {key: 'fpr', label: 'False-positive rate'},
] as const

function Benchmark({data}: {data: Evaluation}) {
  const {benchmark, version, outcomes} = data
  const {current, tradeoffs} = benchmark
  const [preview, setPreview] = useState<number>()
  const metrics: Metrics = tradeoffs.find(item => item.threshold === preview) ?? current
  const active = metrics.threshold === current.threshold

  return <>
    <Tiles items={[
      ['Precision', pct(current.precision)], ['Recall', pct(current.recall)],
      ['F1 score', current.f1.toFixed(3)], ['Average precision', benchmark.averagePrecision.toFixed(3)],
    ]}/>
    <div className="split benchmark">
      <Panel title="Threshold comparison" extra={<small>Ruleset v{version}</small>}>
        <div className="threshold-controls">
          <div className="selector" role="group" aria-label="Preview review threshold">
            {tradeoffs.map(item => <button type="button" key={item.threshold}
              aria-pressed={item.threshold === metrics.threshold}
              onClick={() => setPreview(item.threshold)}>{item.threshold}</button>)}
          </div>
          <small>{active ? 'Active review threshold' : 'Preview threshold'}</small>
        </div>
        <dl className="benchmark-bars">{measures.map(({key, label}) => <div key={key}>
          <dt>{label}</dt>
          <dd><span className={'meter ' + key} aria-hidden="true"><i style={{width: pct(metrics[key])}}/></span>
            <strong>{pct(metrics[key])}</strong></dd>
        </div>)}</dl>
      </Panel>
      <Panel title="Classification results" extra={<small>{benchmark.testSize} held-out samples</small>}>
        <Table cols={['Actual class', 'Flagged', 'Allowed']} rows={[
          ['Suspicious', metrics.tp, metrics.fn], ['Normal', metrics.fp, metrics.tn],
        ]}/>
        <p className="benchmark-note">The review threshold was calibrated on {benchmark.calibrationSize} synthetic samples. The scenario generator supplies the labels.</p>
      </Panel>
    </div>
    <Panel title="Analyst outcomes">
      {outcomes.length ? <Table cols={['Outcome', 'Count']} rows={outcomes.map(item =>
        [fmt(item.kind.replace('CASE_', '')), item.n])}/> : <p className="empty">No analyst outcomes recorded yet.</p>}
    </Panel>
  </>
}

export function Analytics() {
  return <Feed<Evaluation> path="analytics/evaluation">{data => <Benchmark data={data}/>}</Feed>
}
