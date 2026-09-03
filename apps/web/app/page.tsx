import { SystemStatusPanel } from './components/SystemStatusPanel';
import { ModelDiagnosticsPanel } from './components/ModelDiagnosticsPanel';

export default function HomePage() {
  return (
    <main>
      <header className="page-header">
        <h1>Distributed Migration Studio</h1>
        <p>
          An AI-assisted developer platform that analyzes TypeScript microservice systems, maps
          their architecture, predicts the blast radius of API, database, and event-contract
          changes, and verifies migrations under real distributed-system conditions.
        </p>
      </header>

      <SystemStatusPanel />
      <ModelDiagnosticsPanel />
    </main>
  );
}
