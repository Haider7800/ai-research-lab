import type { ScenarioDefinition } from './types.ts'

export const CLEAN_PAYLOAD = `{
  "incident_id": "INC-10482",
  "service_name": "checkout-api",
  "severity": "high",
  "region": "us-east-1",
  "error_rate_pct": 12.4,
  "auto_page": true,
  "affected_endpoints": ["/v1/checkout", "/v1/cart"]
}`

export const SCENARIOS: ScenarioDefinition[] = [
  {
    id: 'clean',
    index: 1,
    title: 'Clean Tool Call',
    blurb: 'Already-valid JSON that matches the strict schema.',
    expected: 'PASS',
    raw: CLEAN_PAYLOAD,
  },
  {
    id: 'markdown',
    index: 2,
    title: 'Markdown + Single Quotes + Trailing Commas',
    blurb: 'Conversational wrapper, ```json fence, single quotes, and trailing commas.',
    expected: 'HEALED',
    raw: `Sure — I prepared the incident tool call.

\`\`\`json
{
  'incident_id': 'INC-10482',
  'service_name': 'checkout-api',
  'severity': 'high',
  'region': 'us-east-1',
  'error_rate_pct': 12.4,
  'auto_page': true,
  'affected_endpoints': ['/v1/checkout', '/v1/cart',],
}
\`\`\`

Let me know if you want me to page the on-call as well.`,
  },
  {
    id: 'truncated',
    index: 3,
    title: 'Truncated Max-Tokens Output',
    blurb: 'max_tokens cut the payload mid-string, leaving braces and quotes open.',
    expected: 'HEALED',
    raw: `{"incident_id":"INC-20991","service_name":"payments-worker","severity":"critical","region":"eu-west-1","error_rate_pct":48.2,"auto_page":true,"affected_endpoints":["/pay","/refund`,
  },
  {
    id: 'types',
    index: 4,
    title: 'Type Drift + Key Aliasing',
    blurb: 'camelCase keys, stringified number/boolean, and a scalar where an array is required.',
    expected: 'HEALED',
    raw: `{
  "incidentId": "INC-33107",
  "serviceName": "inventory-svc",
  "Severity": "medium",
  "region": "ap-south-1",
  "errorRatePct": "7.5",
  "autoPage": "true",
  "affectedEndpoints": "/v2/stock"
}`,
  },
  {
    id: 'enums',
    index: 5,
    title: 'Hallucinated Enum + Out-of-Range Metric',
    blurb: 'SUPER_CRITICAL / us-east hallucinations and an error rate of 142.8%.',
    expected: 'HEALED',
    raw: `{
  "incident_id": "INC-44810",
  "service_name": "auth-gateway",
  "severity": "SUPER_CRITICAL",
  "region": "us-east",
  "error_rate_pct": 142.8,
  "auto_page": false,
  "affected_endpoints": ["/oauth/token"]
}`,
  },
  {
    id: 'escalate',
    index: 6,
    title: 'Missing Required ID / Catastrophic Corruption',
    blurb: 'Required incident_id is absent. SchemaHeal refuses to fabricate identity and escalates.',
    expected: 'ESCALATE',
    raw: `{
  "service_name": "search-indexer",
  "severity": "low",
  "region": "us-west-2",
  "error_rate_pct": 1.1,
  "auto_page": false,
  "affected_endpoints": ["/search"]
}`,
  },
]

export function scenarioById(id: string): ScenarioDefinition {
  return SCENARIOS.find((item) => item.id === id) ?? SCENARIOS[0]
}
