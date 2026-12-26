/**
 * What offlineMapSync.ts counts on from @rnmapbox/maps, read in the installed
 * library. The fake the other tests use (tools/vitest/fake-mapbox-offline.ts)
 * copies these same files, so if an update changes one of them this fails and
 * says what to look at, instead of the fake going on telling an old story.
 *
 * A failure here is not a bug: read the new code, change the fake and the runner
 * if they need it, and then the text expected here.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAPBOX_DIR } from '../../../../tools/vitest/fake-mapbox-offline';

/** Without spaces or line breaks, so a reformat of the library changes nothing here. */
const flat = (text: string): string => text.replace(/\s+/g, '');
const read = (...path: string[]): string => readFileSync(join(MAPBOX_DIR, ...path), 'utf8');

const js = read('src', 'modules', 'offline', 'offlineManager.ts');
const kotlin = read('android', 'src', 'main', 'java', 'com', 'rnmapbox', 'rnmbx', 'modules', 'RNMBXOfflineModule.kt');
const swift = read('ios', 'RNMBX', 'Offline', 'RNMBXOfflineModule.swift');

/** The body of a function, from its name to the next one. */
function body(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  expect(from, `the library no longer has: ${start}`).toBeGreaterThan(-1);
  const to = source.indexOf(end, from + start.length);
  expect(to, `the library no longer has, after ${start}: ${end}`).toBeGreaterThan(-1);
  return flat(source.slice(from, to));
}

describe('@rnmapbox/maps, the JS manager', () => {
  const createPack = body(js, 'async createPack(', 'async invalidatePack(');
  const onProgress = body(js, '_onProgress(e: ProgressEvent)', '_onError(e: ErrorEvent)');

  it('refuses to create a pack it already knows', () => {
    expect(createPack).toContain(flat('if (this._offlinePacks[packOptions.name]) { throw new Error('));
  });

  it('knows a pack only after createPack answers, and drops the events of one it does not know', () => {
    const answered = createPack.indexOf(flat('await MapboxOfflineManager.createPack(packOptions)'));
    const known = createPack.indexOf(flat('this._offlinePacks[packOptions.name] = new OfflinePack('));
    expect(answered).toBeGreaterThan(-1);
    expect(known).toBeGreaterThan(answered);
    expect(flat(js)).toContain(flat('!isUndefined(this._offlinePacks[name]) && isFunction(listenerMap[name])'));
  });

  it('stops listening to a pack when its tiles are done, errors included', () => {
    expect(onProgress).toContain(flat('if (state === RNMBXModule.OfflinePackDownloadState.Complete) { this.unsubscribe(name); }'));
    expect(body(js, 'unsubscribe(packName: string)', 'async _initialize(')).toContain(flat('delete this._errorListeners[packName];'));
  });

  it('reads the phone again on every getPacks and getPack', () => {
    expect(body(js, 'async getPacks()', 'async getPack(')).toContain(flat('await this._initialize(true);'));
    expect(body(js, 'async getPack(name: string)', 'async mergeOfflineRegions(')).toContain(flat('await this._initialize(true);'));
  });
});

/**
 * The library passes on what Mapbox's own store says, and that store is a binary. What it does was read
 * in the machine code of mapbox-common 24.18.2, the one that Maps 11.18.2 brings:
 *
 * - A resource that fails is counted (`erroredResourceCount`) and the load goes on. When nothing is
 *   pending it ends well, short of those. There is no error and no text, whatever they failed for: the
 *   client writes "Couldn't connect to server" in the log for each request, and it stays there.
 * - Only a full disk stops a load: under 12 MB free (12,582,912 bytes) plus the size of the file. Its
 *   text is "Load was canceled", the same one of a load that is canceled or whose region is removed.
 * - A second load of the same region ends the first with "Group load with same identifier started".
 * - Not knowing which tile packs there are does end it: "Failed to resolve tileset descriptors: …".
 *
 * To read another version, unzip common-ndk27-<version>.aar (api.mapbox.com/downloads/v2/releases/maven,
 * com/mapbox/common) and look for those words in libmapbox-common.so: `strings`, and `objdump -d` around
 * them. MapboxCommon for iOS has the same ones.
 */
describe('the store of Mapbox', () => {
  it('is the one that was read', () => {
    expect((JSON.parse(read('package.json')) as { mapbox: unknown }).mapbox).toEqual({ ios: '~> 11.18.2', android: '11.18.2' });
  });

  it('reaches JavaScript as it is: a load that ended well says complete, whatever it is short of', () => {
    expect(body(kotlin, 'fun startLoading(', 'private fun convertRegionsToJSON(')).toContain(
      flat('offlinePackProgressDidChange( progress, metadata, TileRegionPackState.COMPLETE ) } else {'),
    );
    expect(body(swift, 'func startLoading(', 'func convertRegionsToJSON(')).toContain(
      flat('case .success(let _): if let progess = lastProgress { self.offlinePackProgressDidChange(progress: progess, metadata: metadata, state: .complete)'),
    );
  });

  it('cancels a load only when JavaScript pauses the pack, which the apps never do', () => {
    expect(kotlin.match(/\.cancel\(\)/g)).toHaveLength(1);
    expect(body(kotlin, 'fun pausePackDownload(', 'fun setTileCountLimit(')).toContain('cancelable?.cancel()');
    expect(swift.match(/\.cancel\(\)/g)).toHaveLength(1);
    expect(body(swift, 'func pausePackDownload(', 'func setTileCountLimit(')).toContain('cancelables.forEach{$0.cancel()}');
  });

  it('and an error says only its text', () => {
    expect(flat(kotlin)).toContain(flat('writableMapOf( "name" to name, "message" to error.message )'));
    expect(flat(swift)).toContain(flat('payload: ["name": name, "message": error.localizedDescription]'));
  });
});

describe('@rnmapbox/maps on Android', () => {
  const startLoading = body(kotlin, 'fun startLoading(', 'private fun convertRegionsToJSON(');

  it('opens its store with the token of that moment, and says when a token is set', () => {
    expect(flat(kotlin)).toContain(flat('val tileStore: TileStore by lazy { val result = TileStore.create() result.setAccessToken(RNMBXModule.getAccessToken(mReactContext));'));
    const main = read('android', 'src', 'main', 'java', 'com', 'rnmapbox', 'rnmbx', 'modules', 'RNMBXModule.kt');
    expect(body(main, 'fun setAccessToken(', 'fun setWellKnownTileServer(')).toContain(
      flat('mReactContext.runOnUiQueueThread(Runnable { setMapboxAccessToken(reactApplicationContext, accessToken) promise.resolve(accessToken) })'),
    );
  });

  it('answers createPack when the download starts, and gives failures later as events', () => {
    expect(body(kotlin, 'fun createPack(', 'fun getPackStatus(')).toContain(flat('startLoading(pack = actPack).map {'));
    expect(startLoading).toContain(flat('tileRegionPacks[id]!!.cancelable = task return Result.success(Unit)'));
    expect(startLoading).toContain(flat('offlinePackDidReceiveError(name = id, error = error)'));
  });

  it('ends without telling JavaScript when nothing had to be fetched', () => {
    expect(startLoading).toContain('tileregioncompleted,butgotnoprogressinformation');
  });

  it('downloads on any network, and accepts tiles that expired', () => {
    expect(startLoading).toContain('.networkRestriction(NetworkRestriction.NONE)');
    expect(startLoading).toContain('.acceptExpired(true)');
  });

  it('says complete from the two counts alone, so also with nothing to download', () => {
    expect(flat(kotlin)).toContain(flat('val completed = (region.completedResourceCount == region.requiredResourceCount)'));
  });

  it('says complete in the event of the last tile pack too, and again at the end', () => {
    expect(flat(kotlin)).toContain(flat('"state" to (if (progress.hasCompleted()) TileRegionPackState.COMPLETE.rawValue else state.rawValue)'));
    expect(startLoading).toContain(flat('offlinePackProgressDidChange( progress, metadata, TileRegionPackState.COMPLETE )'));
  });

  it('does not say that the style arrived: the last event only repeats the counts of the last tile pack', () => {
    expect(startLoading).toContain(flat('expected.value?.also { val progress = lastProgress if (progress != null) { offlinePackProgressDidChange( progress,'));
    expect(body(kotlin, 'private fun _makeRegionStatusPayload(name:String', 'private fun offlinePackProgressDidChange(')).not.toMatch(/stylepack/i);
  });

  it('answers deletePack the same when the store could not delete', () => {
    // `also` on a null value still runs, so the `?: run` with the error never does.
    expect(body(kotlin, 'fun deletePack(', 'fun getPacks(')).toContain(flat('expected.value.also {'));
  });

  it('fails getPackStatus for a region that is not on the phone, which is how a delete is checked', () => {
    expect(body(kotlin, 'fun getPackStatus(', 'fun resumePackDownload(')).toContain(flat('promise.reject(LOG_TAG, expected.error!!.message)'));
  });

  it('resumes by loading the same region again', () => {
    expect(body(kotlin, 'fun resumePackDownload(', 'fun pausePackDownload(')).toContain(flat('startLoading(pack).map { null }'));
  });

  it('stops the screen while it reads the packs', () => {
    expect(body(kotlin, 'fun getPacks(', 'fun startLoading(')).toContain('UiThreadUtil.runOnUiThread(');
    expect(flat(kotlin)).toContain('countDownLatch.await()');
  });

  it('tells the bytes that came from the network', () => {
    expect(flat(kotlin)).toContain(flat('"loadedResourceSize" to progress.loadedResourceSize'));
  });
});

describe('@rnmapbox/maps on iOS', () => {
  const startLoading = body(swift, 'func startLoading(', 'func convertRegionsToJSON(');

  it('answers createPack when the download starts', () => {
    expect(body(swift, 'func createPack(', 'func getPackStatus(')).toContain(flat('self.startLoading(pack: actPack) resolver(['));
  });

  it('loads the style apart from the tiles, and reports its failure with the name of the pack', () => {
    expect(startLoading).toContain(flat('threadedOfflineManager.loadStylePack(for: styleURI'));
    expect(startLoading).toContain(flat('downloadError = true self.offlinePackDidReceiveError(name: id, error: error)'));
    expect(startLoading).toContain(flat('self.tileStore.loadTileRegion(forId: id'));
  });

  it('does not say that the style arrived', () => {
    expect(startLoading).toContain(flat('case let .success(stylePack): break'));
    expect(body(swift, 'func _makeRegionStatusPayload(_ name:String', 'func makeProgressEvent(')).not.toMatch(/stylepack/i);
  });

  it('downloads on any network', () => {
    expect(startLoading).toContain(flat('networkRestriction: .none'));
  });

  it('says complete in the event of the last tile pack too, and again at the end', () => {
    expect(flat(swift)).toContain(flat('"state": (progress.hasCompleted()) ? State.complete.rawValue : state.rawValue'));
    expect(startLoading).toContain(flat('self.offlinePackProgressDidChange(progress: progess, metadata: metadata, state: .complete)'));
  });

  it('writes the name of a pack and the text of the SDK to the console, unless the callback takes them', () => {
    expect(flat(swift)).toContain(flat('message: "Unable to fetch region for \\(name)"'));
    expect(startLoading).toContain(flat('message: "RNMBXOfflineModule: startLoading: error loading tile region: " + error.localizedDescription'));
    expect(startLoading).toContain(flat('message: "RNMBXOfflineModule: startLoading: error loading style pack: " + error.localizedDescription'));
    expect(flat(read('src', 'utils', 'Logger.ts'))).toContain(flat('if (!this.logCallback || !this.logCallback(log)) {'));
    expect(read('src', 'Mapbox.native.ts')).toContain('export { default as Logger');
  });
});
