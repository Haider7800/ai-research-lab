import type { ToolSchema } from './types.ts'

export const CREATE_INCIDENT_TICKET_SCHEMA: ToolSchema = {
  name: 'create_incident_ticket',
  description:
    'Open a production incident ticket from an agent tool call. incident_id is an un-inferable identity key and is never fabricated.',
  required: [
    'incident_id',
    'service_name',
    'severity',
    'region',
    'error_rate_pct',
    'auto_page',
    'affected_endpoints',
  ],
  properties: {
    incident_id: {
      type: 'string',
      required: true,
      identifier: true,
      aliases: ['incidentId', 'incidentID', 'incident-id'],
      description: 'Stable incident identifier. Missing values escalate; they are never invented.',
    },
    service_name: {
      type: 'string',
      required: true,
      aliases: ['serviceName', 'service', 'svc_name', 'svcName'],
      description: 'Owning service that emitted the failure.',
    },
    severity: {
      type: 'string',
      required: true,
      enum: ['low', 'medium', 'high', 'critical'],
      aliases: ['Severity', 'sev', 'priority'],
      description: 'Incident severity enum.',
    },
    region: {
      type: 'string',
      required: true,
      enum: ['us-east-1', 'us-west-2', 'eu-west-1', 'ap-south-1'],
      aliases: ['aws_region', 'awsRegion', 'cloud_region'],
      description: 'Cloud region enum.',
    },
    error_rate_pct: {
      type: 'number',
      required: true,
      minimum: 0,
      maximum: 100,
      aliases: ['errorRatePct', 'error_rate', 'errorRate', 'error_pct'],
      description: 'Observed error rate percentage, clamped to 0..100.',
    },
    auto_page: {
      type: 'boolean',
      required: true,
      aliases: ['autoPage', 'page_oncall', 'pageOncall'],
      description: 'Whether the on-call rotation should be paged automatically.',
    },
    affected_endpoints: {
      type: 'array',
      required: true,
      items: { type: 'string' },
      aliases: ['affectedEndpoints', 'endpoints', 'affected_paths'],
      description: 'HTTP endpoints impacted by the incident.',
    },
  },
}

export const SCHEMA_FIELD_ORDER = [
  'incident_id',
  'service_name',
  'severity',
  'region',
  'error_rate_pct',
  'auto_page',
  'affected_endpoints',
] as const
