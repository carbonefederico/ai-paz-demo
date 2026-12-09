#!/bin/bash
# Render the chart and assert critical wiring and snapshot integrity.
set -euo pipefail
cd "$(dirname "$0")/.."
helm dependency update >/dev/null
helm template ai-paz-demo . -n ping-devops-fcarbone > /tmp/ai-paz-demo-render-check.yaml
node --input-type=module - <<'JS'
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const directory = '../../server-profiles/pingauthorizepap/policies';
for (const name of readdirSync(directory).filter(name => name.endsWith('.SNAPSHOT'))) {
  if (name.includes(' ')) throw new Error(`${name}: snapshot filename contains spaces`);
  const items = JSON.parse(readFileSync(`${directory}/${name}`, 'utf8'));
  if (items.at(-1)['@class'] !== 'DataStreamFooter') throw new Error(`${name}: footer missing`);
  const hash = createHash('sha256');
  for (const item of items.slice(0, -1)) hash.update(JSON.stringify(item));
  if (items.at(-1).digest !== hash.digest('base64')) throw new Error(`${name}: stale digest`);
}
JS
ruby -ryaml - <<'RUBY'
docs = YAML.load_stream(File.read('/tmp/ai-paz-demo-render-check.yaml')).compact
find = lambda do |kind, name|
  docs.find { |d| d['kind'] == kind && d.dig('metadata', 'name') == name }
end

[
  ['Deployment', 'adapter'], ['Deployment', 'agentgateway'],
  ['Deployment', 'demo-mcp'], ['StatefulSet', 'pingauthorize'],
  ['StatefulSet', 'pingauthorizepap'], ['Service', 'agentgateway'],
  ['Service', 'adapter'], ['Service', 'demo-mcp'],
  ['Service', 'pingauthorizepap']
].each do |kind, suffix|
  raise "missing #{kind}/ai-paz-demo-#{suffix}" unless find.call(kind, "ai-paz-demo-#{suffix}")
end

cfg = find.call('ConfigMap', 'ai-paz-demo-agentgateway-config').dig('data', 'agentgateway.yaml')
raise 'backend mismatch' unless cfg.include?('ai-paz-demo-demo-mcp:3000/mcp/portfolio')
raise 'adapter mismatch' unless cfg.include?('ai-paz-demo-adapter:8082')
raise 'host mismatch' unless cfg.include?('x-client-host: ai-paz-demo-ag.ping-devops.com')

raise 'sideband secret missing' unless find.call('Secret', 'ai-paz-demo-sideband').dig('stringData', 'SECRET_HEADER_VALUE')
paz_env = find.call('StatefulSet', 'ai-paz-demo-pingauthorize').dig('spec', 'template', 'spec', 'containers', 0, 'env')
raise 'PAZ secret mismatch' unless paz_env.any? { |e| e['name'] == 'SIDEBAND_SHARED_SECRET' && e.dig('valueFrom', 'secretKeyRef', 'name') == 'ai-paz-demo-sideband' }
adapter_env = find.call('Deployment', 'ai-paz-demo-adapter').dig('spec', 'template', 'spec', 'containers', 0, 'env')
raise 'adapter secret mismatch' unless adapter_env.any? { |e| e['name'] == 'SECRET_HEADER_VALUE' && e.dig('valueFrom', 'secretKeyRef', 'name') == 'ai-paz-demo-sideband' }

docs.select { |d| d['kind'] == 'Service' }.each do |service|
  raise "admin port exposed: #{service.dig('metadata', 'name')}" if service.dig('spec', 'ports').any? { |p| p['port'] == 15_000 }
end
ag = find.call('Ingress', 'ai-paz-demo-agentgateway')
raise 'SSE annotation missing' unless ag.dig('metadata', 'annotations', 'nginx.ingress.kubernetes.io/proxy-buffering') == 'off'
raise 'ingress count mismatch' unless docs.count { |d| d['kind'] == 'Ingress' } == 2
certs = docs.select { |d| d['kind'] == 'Certificate' }
raise 'public certificate count mismatch' unless certs.count { |c| c.dig('spec', 'issuerRef', 'name') == 'letsencrypt-pdo' } == 2
raise 'private certificate count mismatch' unless certs.count { |c| c.dig('spec', 'issuerRef', 'name').end_with?('-internal-ca') } == 2

puts 'render-check OK'
RUBY
