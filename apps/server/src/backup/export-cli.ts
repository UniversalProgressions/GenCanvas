import { listProjects } from '../db/repository'
import { snapshotProject } from './snapshot'

try {
  const projects = listProjects()
  const files = projects.map((project) => snapshotProject(project.id))
  console.log(JSON.stringify({ exported: files.length, files }, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
