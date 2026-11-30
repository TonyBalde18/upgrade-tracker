import '@xyflow/react/dist/style.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  useReactFlow,
  type Node,
  type NodeChange,
} from '@xyflow/react'
import { Maximize, Workflow, Shuffle } from 'lucide-react'
import { toast } from 'sonner'
import { useTracker, undo } from '@/store/tracker'
import { useCustomerFilter, useUi } from '@/store/ui'
import { resetCanvasPositions, saveCanvasPositions } from '@/store/upgradeActions'
import { ARCHIVE_AFTER_DAYS, byStartDate, isActiveUpgrade, isArchived } from '@/lib/upgrade/logic'
import { todayCet } from '@/lib/dates'
import { phaseTone, tones } from '@/theme/brand'
import { useAppliedTheme } from '@/app/ThemeApplier'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Select'
import { EmptyState } from '@/components/ui/EmptyState'
import { Tooltip } from '@/components/ui/Tooltip'
import { CustomerFilter } from '@/components/ui/CustomerFilter'
import { buildGraph, type CanvasNode, type PhaseNode } from './graph'
import { edgeTypes, nodeTypes } from './nodes'

function upgradeIdOf(nodeId: string): string {
  if (nodeId.startsWith('lane:')) return nodeId.slice(5)
  return nodeId.slice(0, nodeId.lastIndexOf(':'))
}

function Canvas() {
  const doc = useTracker((s) => s.doc)
  const { settings, customers, upgrades } = doc
  const navigate = useNavigate()
  const rf = useReactFlow()
  const theme = useAppliedTheme()
  const setNewUpgradeOpen = useUi((s) => s.setNewUpgradeOpen)
  const [status, setStatus] = useState('all')
  const [family, setFamily] = useState('all')
  /** active = not finished; recent = also finished ones not archived yet; all = with archived */
  const [scope, setScope] = useState<'active' | 'recent' | 'all'>('active')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const customerIds = useMemo(() => customers.map((c) => c.id), [customers])
  const picked = useCustomerFilter(customerIds)
  const visible = useMemo(
    () =>
      upgrades
        .filter((u) =>
          scope === 'all'
            ? true
            : scope === 'recent'
              ? !isArchived(u, settings, todayCet())
              : isActiveUpgrade(u, settings),
        )
        .filter((u) => status === 'all' || u.scheduleStatus === status)
        .filter((u) => family === 'all' || u.family === family)
        .filter((u) => !picked || picked.has(u.customerId))
        .sort(byStartDate),
    [upgrades, scope, status, family, picked, settings],
  )

  const graph = useMemo(
    () => buildGraph({ upgrades: visible, customers, settings, expanded }),
    [visible, customers, settings, expanded],
  )
  const [nodes, setNodes] = useState<CanvasNode[]>(graph.nodes)
  useEffect(() => setNodes(graph.nodes), [graph.nodes])

  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    setNodes((ns) =>
      applyNodeChanges(
        changes.filter((c) => c.type !== 'remove'),
        ns,
      ),
    )
  }, [])

  // fit the view when the set of lanes changes
  const fitKey = visible.map((u) => u.id).join(',')
  const lastFit = useRef('')
  useEffect(() => {
    if (lastFit.current === fitKey) return
    lastFit.current = fitKey
    const id = setTimeout(() => void rf.fitView({ padding: 0.12, duration: 600, maxZoom: 1 }), 60)
    return () => clearTimeout(id)
  }, [fitKey, rf])

  const onNodeDragStop = useCallback((_: unknown, _node: Node, dragged: Node[]) => {
    const byUpgrade = new Map<string, Record<string, { x: number; y: number }>>()
    for (const n of dragged) {
      const uid = upgradeIdOf(n.id)
      const key = n.id.startsWith('lane:') ? 'lane' : n.id.slice(n.id.lastIndexOf(':') + 1)
      const rec = byUpgrade.get(uid) ?? {}
      rec[key] = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
      byUpgrade.set(uid, rec)
    }
    const current = useTracker.getState().doc.upgrades
    for (const [uid, rec] of byUpgrade) {
      const u = current.find((x) => x.id === uid)
      if (u) saveCanvasPositions(uid, { ...(u.canvas.nodePositions ?? {}), ...rec })
    }
  }, [])

  const onNodeClick = useCallback((_: unknown, node: Node) => {
    if (node.type !== 'phase') return
    setExpanded((s) => {
      const n = new Set(s)
      if (n.has(node.id)) n.delete(node.id)
      else n.add(node.id)
      return n
    })
  }, [])
  const onNodeDoubleClick = useCallback(
    (_: unknown, node: Node) => {
      if (node.type === 'phase' || node.type === 'lane')
        navigate(`/upgrades/${upgradeIdOf(node.id)}`)
    },
    [navigate],
  )

  const hasCustom = visible.some((u) => u.canvas.nodePositions)
  const families = [...new Set(upgrades.map((u) => u.family))].sort()

  const miniColor = (n: Node) => {
    if (n.type === 'phase') {
      const d = (n as PhaseNode).data
      if (d.step.state === 'current') return '#E1292C'
      return tones[phaseTone[d.step.phase]].solid
    }
    if (n.type === 'lane') return 'rgba(148,163,184,0.18)'
    return 'transparent'
  }

  if (upgrades.length === 0) {
    return (
      <div className="p-4 md:p-8">
        <EmptyState
          icon={<Workflow />}
          title="No upgrades yet"
          body="Create the first one and it will flow onto the canvas."
          actions={
            <Button variant="primary" onClick={() => setNewUpgradeOpen(true)}>
              New upgrade
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className="ut-flow bg-pattern-grid relative h-full">
      <ReactFlow<CanvasNode>
        nodes={nodes}
        edges={graph.edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={onNodeDragStop}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        colorMode={theme}
        minZoom={0.15}
        maxZoom={1.8}
        deleteKeyCode={null}
        nodesConnectable={false}
        elementsSelectable
        zoomOnDoubleClick={false}
        onlyRenderVisibleElements
        fitView
        fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
      >
        <Background
          id="dots"
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1.4}
          color="var(--ut-border-strong)"
        />
        <Background
          id="grid"
          variant={BackgroundVariant.Lines}
          gap={192}
          color="var(--ut-border)"
        />
        <MiniMap
          pannable
          zoomable
          nodeColor={miniColor}
          nodeStrokeWidth={0}
          maskColor={theme === 'dark' ? 'rgba(15,1,0,0.65)' : 'rgba(247,244,244,0.7)'}
        />
        <Controls showInteractive={false} position="bottom-left" />

        <Panel position="top-left" className="!m-3">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface/90 p-2 shadow-card backdrop-blur">
            <CustomerFilter />
            <div className="w-40">
              <Select
                size="sm"
                ariaLabel="Status"
                value={status}
                onChange={setStatus}
                options={[
                  { value: 'all', label: 'All statuses' },
                  ...settings.scheduleStatuses.map((s) => ({ value: s.id, label: s.label })),
                ]}
              />
            </div>
            <div className="w-36">
              <Select
                size="sm"
                ariaLabel="Release"
                value={family}
                onChange={setFamily}
                options={[
                  { value: 'all', label: 'All releases' },
                  ...families.map((f) => ({ value: f, label: f })),
                ]}
              />
            </div>
            <Tooltip
              content={`Recent adds upgrades finished in the last ${ARCHIVE_AFTER_DAYS} days. Older ones are archived.`}
            >
              <div className="w-40">
                <Select
                  size="sm"
                  ariaLabel="Which upgrades"
                  value={scope}
                  onChange={(v) => setScope(v as typeof scope)}
                  options={[
                    { value: 'active', label: 'Active' },
                    { value: 'recent', label: 'Recent' },
                    { value: 'all', label: 'All + archived' },
                  ]}
                />
              </div>
            </Tooltip>
            <Tooltip content={hasCustom ? 'Forget dragged positions' : 'Already auto-laid out'}>
              <span>
                <Button
                  size="sm"
                  disabled={!hasCustom}
                  onClick={() => {
                    resetCanvasPositions(visible.map((u) => u.id))
                    toast('Auto-layout applied', { action: { label: 'Undo', onClick: undo } })
                    setTimeout(
                      () => void rf.fitView({ padding: 0.12, duration: 600, maxZoom: 1 }),
                      60,
                    )
                  }}
                >
                  <Shuffle className="h-3.5 w-3.5" /> Auto-layout
                </Button>
              </span>
            </Tooltip>
            <Tooltip content="Fit everything in view">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void rf.fitView({ padding: 0.12, duration: 600, maxZoom: 1 })}
                aria-label="Fit view"
              >
                <Maximize className="h-3.5 w-3.5" />
              </Button>
            </Tooltip>
          </div>
        </Panel>

        <Panel position="bottom-center" className="!mb-3">
          <div className="rounded-full border border-border bg-surface/85 px-3 py-1 text-[0.7rem] text-subtle backdrop-blur">
            Click a phase to expand it · double-click to open the plan · drag lanes by their header,
            or drag single phases
          </div>
        </Panel>

        {visible.length === 0 && (
          <Panel position="top-center" className="!mt-24">
            <div className="rounded-xl border border-border bg-surface p-4 text-sm text-muted shadow-card">
              No upgrades match these filters.
            </div>
          </Panel>
        )}
      </ReactFlow>
    </div>
  )
}

export default function CanvasPage() {
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  )
}
