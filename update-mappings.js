import fs from 'fs'
import { runMappingsWorker } from './utils/mappings.js'

const result = await runMappingsWorker()

let summary = `No mapping changes detected (${result.count} entries)`
if (result.changed && result.tracksChanged) {
    summary = `Updated data/mappings.json & data/tracks.json (Total: ${result.count} | AniList: ${result.tracks.Entry.Anilist_Id} | +${result.added} added, ${result.updated} replaced, ${result.removed} removed)`
} else if (result.changed) {
    summary = `Updated data/mappings.json (Total: ${result.count} | +${result.added} added, ${result.updated} replaced, ${result.removed} removed)`
} else if (result.tracksChanged) {
    summary = `Updated data/tracks.json (Total: ${result.count} | AniList: ${result.tracks.Entry.Anilist_Id})`
}

fs.writeFileSync('changes.txt', summary)
console.log(summary)
