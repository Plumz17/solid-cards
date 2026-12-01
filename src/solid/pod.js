import {
  buildThing,
  createContainerAt,
  createAclFromFallbackAcl,
  createSolidDataset,
  deleteContainer,
  deleteFile,
  getContainedResourceUrlAll,
  getDate,
  getFallbackAcl,
  getFile,
  getInteger,
  getResourceAcl,
  getSourceUrl,
  getSolidDataset,
  getSolidDatasetWithAcl,
  getStringNoLocale,
  hasAccessibleAcl,
  hasFallbackAcl,
  getThing,
  getThingAll,
  getUrl,
  getUrlAll,
  removeThing,
  saveFileInContainer,
  saveSolidDatasetAt,
  saveAclFor,
  setPublicDefaultAccess,
  setThing,
} from "@inrupt/solid-client";
import { getPublicAccess, setPublicAccess } from "@inrupt/solid-client/universal";
import { getSolidFetch } from "./auth.js";
import { removeFromIndex } from "./sharing.js";

// Pod access: the only place decks are read from and written to the pod. Everything returned to the
// screens is a plain object; the Turtle/RDF details stay inside this file.
// Deck shape: { name, description, dateCreated, isBasedOn?, cards: [{ front, back, image?, backImage? }] }

const STORAGE = "http://www.w3.org/ns/pim/space#storage"; // profile field that points to the pod root
const SCHEMA = "https://schema.org/";                     // vocabulary used for decks and cards
const DECK_SUFFIX = "#deck";                              // the deck itself is the "#deck" entry of its file
// Image types a card may use, mapped to the file extension we save them with.
const IMAGE_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
]);
// Largest image allowed (5 MB), so the pod doesn't fill up with huge files.
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const deckImageCache = new Map();

// Does something exist at this URL? true = yes, false = 404, anything else (e.g. 403) is an error.
async function resourceExists(url, fetch) {
  let response = await fetch(url, { method: "HEAD" });
  if (response.status === 405 || response.status === 501) {
    response = await fetch(url, { headers: { Accept: "text/turtle" } });
  }
  if (response.ok) return true;
  if (response.status === 404) return false;
  throw new Error(`Couldn't access pod resource ${url}: ${response.status} ${response.statusText}`);
}

// Create the folder at `url` unless it already exists.
async function ensureContainer(url, fetch) {
  if (await resourceExists(url, fetch)) return;
  await createContainerAt(url, { fetch });
}

// Every deck lives in its own folder: <pod>/solidcard/decks/<name>/<name>.ttl.
// Returns that folder's URL, and refuses any other location so the app only touches its own files.
function getDeckFolderInfo(deckUrl) {
  const parsed = new URL(deckUrl);
  const parentUrl = new URL(".", parsed);
  if (!/\/solidcard\/decks\/[^/]+\/$/.test(parentUrl.pathname)) {
    throw new Error("Decks must be stored in their own folder under solidcard/decks/.");
  }
  return { folderUrl: parentUrl.href };
}

// Is this image stored in the deck's own folder? A deck file could point at any URL, so images
// from anywhere else are ignored (never shown from the file, copied or deleted).
function isOwnedDeckImage(deckUrl, imageUrl) {
  const { folderUrl } = getDeckFolderInfo(deckUrl);
  const folder = new URL(folderUrl);
  const image = new URL(imageUrl);
  return image.origin === folder.origin && image.pathname.startsWith(folder.pathname);
}

// Check an image before uploading it: allowed type and size. Throws a readable message if not.
export function validateDeckImage(file) {
  if (!IMAGE_TYPES.has(file.type)) {
    throw new Error("Choose a JPEG, PNG, GIF, or WebP image.");
  }
  if (file.size > MAX_IMAGE_SIZE) {
    throw new Error("Images must be 5 MB or smaller.");
  }
}

// Upload an image into the deck's folder. -> URL of the saved image
// The folder's access is set first, so a public deck's new image is public too.
async function setDeckImagesDefaultAccessInFolder(folderUrl, readable, fetch) {
  const folder = await getSolidDatasetWithAcl(folderUrl, { fetch });
  if (!hasAccessibleAcl(folder)) {
    throw new Error(`Couldn't access the permissions for deck folder ${folderUrl}.`);
  }

  let acl = getResourceAcl(folder);
  if (!acl) {
    if (!hasFallbackAcl(folder) || !getFallbackAcl(folder)) {
      throw new Error(`Couldn't find an editable access-control list for deck folder ${folderUrl}.`);
    }
    acl = createAclFromFallbackAcl(folder);
  }

  const updatedAcl = setPublicDefaultAccess(acl, {
    read: readable,
    write: false,
    append: false,
    control: false,
  });
  await saveAclFor(folder, updatedAcl, { fetch });
}

export async function uploadDeckImages(deckUrl, files) {
  files.forEach(validateDeckImage);
  if (files.length === 0) return [];

  const fetch = getSolidFetch();
  const { folderUrl } = getDeckFolderInfo(deckUrl);
  await ensureContainer(folderUrl, fetch);

  const deckExists = await resourceExists(deckUrl, fetch);
  if (deckExists) {
    const deckAccess = await getPublicAccess(deckUrl, { fetch });
    if (deckAccess) await setDeckImagesDefaultAccessInFolder(folderUrl, deckAccess.read, fetch);
  } else {
    await setDeckImagesDefaultAccessInFolder(folderUrl, false, fetch);
  }

  const results = await Promise.allSettled(files.map(async (file) => {
    const filename = `image-${crypto.randomUUID()}.${IMAGE_TYPES.get(file.type)}`;
    const upload = new File([file], filename, { type: file.type });
    const savedFile = await saveFileInContainer(folderUrl, upload, { fetch });
    return getSourceUrl(savedFile);
  }));
  const uploaded = results.filter((result) => result.status === "fulfilled").map((result) => result.value);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) {
    const cleanupErrors = [];
    for (const imageUrl of uploaded) {
      try {
        await deleteFile(imageUrl, { fetch });
      } catch (error) {
        cleanupErrors.push(error.message);
      }
    }
    const reason = failed.reason instanceof Error ? failed.reason.message : String(failed.reason);
    const cleanupMessage = cleanupErrors.length ? ` Image cleanup failed: ${cleanupErrors.join("; ")}` : "";
    throw new Error(`Couldn't upload a deck image: ${reason}.${cleanupMessage}`);
  }
  return uploaded;
}

export async function uploadDeckImage(deckUrl, file) {
  const [imageUrl] = await uploadDeckImages(deckUrl, [file]);
  return imageUrl;
}

// Make every file in the deck's folder readable by everyone (readable = true) or only by the owner.
// The folder's permission file (ACL) is edited, so new images inherit the setting automatically.
export async function setDeckImagesDefaultAccess(deckUrl, readable) {
  const fetch = getSolidFetch();
  const { folderUrl } = getDeckFolderInfo(deckUrl);
  await ensureContainer(folderUrl, fetch);
  await setDeckImagesDefaultAccessInFolder(folderUrl, readable, fetch);
}

// Make the images follow the deck's visibility. Does nothing if the deck has no images.
// Called by sharing.js when the user switches between Public and Private.
export async function syncDeckImagesAccess(deckUrl, readable) {
  const imageUrls = await getDeckImageUrls(deckUrl);
  if (imageUrls.length) await setDeckImagesDefaultAccess(deckUrl, readable);
}

// Download an image (logged in, so private decks work) as a Blob the browser can show.
// components.jsx calls this instead of importing the Solid library itself.
export function loadDeckImage(imageUrl) {
  let filePromise = deckImageCache.get(imageUrl);
  if (!filePromise) {
    filePromise = getFile(imageUrl, { fetch: getSolidFetch() });
    deckImageCache.set(imageUrl, filePromise);
    filePromise.catch(() => {
      if (deckImageCache.get(imageUrl) === filePromise) deckImageCache.delete(imageUrl);
    });
  }
  return filePromise;
}

// Copy an image into another deck's folder (used when cloning). -> URL of the new copy
export async function copyDeckImage(imageUrl, targetDeckUrl) {
  const [copyUrl] = await copyDeckImages([imageUrl], targetDeckUrl);
  return copyUrl;
}

export async function copyDeckImages(imageUrls, targetDeckUrl) {
  const fetch = getSolidFetch();
  const files = await Promise.all(imageUrls.map(async (imageUrl) => {
    const file = await getFile(imageUrl, { fetch });
    return new File([file], "image", { type: file.type });
  }));
  return uploadDeckImages(targetDeckUrl, files);
}

// Delete one image, but only if it is inside this deck's own folder.
export async function deleteDeckImage(deckUrl, imageUrl) {
  if (!isOwnedDeckImage(deckUrl, imageUrl)) return;
  await deleteFile(imageUrl, { fetch: getSolidFetch() });
}

// List every image URL the deck's cards use (front and back), keeping only the ones in its own folder.
export async function getDeckImageUrls(deckUrl) {
  const dataset = await getSolidDataset(deckUrl, { fetch: getSolidFetch() });
  const deckThing = getThing(dataset, `${deckUrl}${DECK_SUFFIX}`);
  if (!deckThing) throw new Error("This file is not a SolidCard deck.");
  return getUrlAll(deckThing, `${SCHEMA}hasPart`)
    .map((url) => getThing(dataset, url))
    .filter(Boolean)
    .flatMap((card) => {
      const answerUrl = getUrl(card, `${SCHEMA}acceptedAnswer`);
      const answer = answerUrl && getThing(dataset, answerUrl);
      return [getUrl(card, `${SCHEMA}image`), answer && getUrl(answer, `${SCHEMA}image`)];
    })
    .filter((url) => url && isOwnedDeckImage(deckUrl, url));
}

// Read a WebID's profile and find where that person's pod starts. -> pod root URL, ending in "/"
// Works for anyone's profile (profiles are public), so it is also used to look up friends.
export async function findStorage(webId) {
  // Read the profile document and look up where the pod's root folder is.
  const profile = await getSolidDataset(webId, { fetch: getSolidFetch() });
  const person = getThing(profile, webId);
  const storageUrl = person && getUrl(person, STORAGE);
  if (!storageUrl) {
    throw new Error(`No pod storage location is listed in the profile for ${webId}.`);
  }
  return storageUrl.endsWith("/") ? storageUrl : `${storageUrl}/`;
}

// Find the user's pod and make sure <pod>/solidcard/decks/ exists. -> URL of the decks folder
export async function ensureDecksContainer(webId) {
  const fetch = getSolidFetch();
  const storage = await findStorage(webId);

  // Build the fixed path <pod>/solidcard/decks/ and create each folder if it is missing.
  const appContainer = new URL("solidcard/", storage).href;
  const decksContainer = new URL("decks/", appContainer).href;
  await ensureContainer(appContainer, fetch);
  await ensureContainer(decksContainer, fetch);
  return decksContainer;
}

// Turn the downloaded Turtle file into a plain deck object.
function getDeckData(dataset, deckUrl) {
  // The deck's own entry ("file#deck"); without it this is not one of our files.
  const deckThing = getThing(dataset, `${deckUrl}${DECK_SUFFIX}`);
  if (!deckThing) {
    throw new Error("This file is not a SolidCard deck.");
  }

  // Each card is its own entry linked from the deck; its answer is another entry linked from the card.
  const cards = getUrlAll(deckThing, `${SCHEMA}hasPart`)
    .map((url) => {
      const card = getThing(dataset, url);
      if (!card) throw new Error(`Deck card data is missing from ${deckUrl}.`);
      const answerUrl = getUrl(card, `${SCHEMA}acceptedAnswer`);
      const answer = answerUrl && getThing(dataset, answerUrl);
      const imageUrl = getUrl(card, `${SCHEMA}image`);
      const backImageUrl = answer && getUrl(answer, `${SCHEMA}image`);
      return {
        position: getInteger(card, `${SCHEMA}position`) ?? Number.MAX_SAFE_INTEGER,
        front: getStringNoLocale(card, `${SCHEMA}text`) ?? "",
        back: answer ? getStringNoLocale(answer, `${SCHEMA}text`) ?? "" : "",
        image: imageUrl && isOwnedDeckImage(deckUrl, imageUrl) ? imageUrl : undefined,
        backImage: backImageUrl && isOwnedDeckImage(deckUrl, backImageUrl) ? backImageUrl : undefined,
      };
    })
    .sort((a, b) => a.position - b.position) // keep the cards in their saved order
    .map(({ front, back, image, backImage }) => ({ front, back, image, backImage }));

  // Missing fields become empty values so the screens never get undefined text.
  return {
    name: getStringNoLocale(deckThing, `${SCHEMA}name`) ?? "",
    description: getStringNoLocale(deckThing, `${SCHEMA}description`) ?? "",
    dateCreated: getDate(deckThing, `${SCHEMA}dateCreated`)?.toISOString().slice(0, 10) ?? "",
    isBasedOn: getUrl(deckThing, `${SCHEMA}isBasedOn`) ?? undefined,
    cards,
  };
}

// List the decks in a folder. -> [{ url, name, cardCount, isBasedOn? }]
export async function listDecks(containerUrl) {
  const fetch = getSolidFetch();
  // A folder is a dataset too; it lists the files inside it. Only .ttl files can be decks.
  const container = await getSolidDataset(containerUrl, { fetch });
  const deckFolders = getContainedResourceUrlAll(container)
    .filter((url) => new URL(url).pathname.endsWith("/"));
  // allSettled: right after a delete the listing can still name the removed folder (404), so skip
  // folders that can't be opened instead of failing the whole list.
  const folderResults = await Promise.allSettled(deckFolders.map((folderUrl) => getSolidDataset(folderUrl, { fetch })));
  const folders = folderResults.filter((r) => r.status === "fulfilled").map((r) => r.value);
  const urls = folders.flatMap((folder) => getContainedResourceUrlAll(folder)
    .filter((url) => url.toLowerCase().endsWith(".ttl")));

  // Open every file to get its name and card count.
  const results = await Promise.allSettled(urls.map(async (url) => {
    const deck = await loadDeck(url);
    return {
      url,
      name: deck.name,
      cardCount: deck.cards.length,
      isBasedOn: deck.isBasedOn,
    };
  }));

  // One unreadable file must not hide the other decks; only fail if nothing could be read.
  const decks = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
  const failed = results.find((r) => r.status === "rejected");
  if (decks.length === 0 && failed) throw failed.reason;
  // The pod lists folders in no fixed order, so sort A–Z by name to keep the list stable.
  return decks.sort((a, b) => a.name.localeCompare(b.name));
}

// Download one deck file. Rejects (with a message) if it is private, missing or not a deck.
export async function loadDeck(deckUrl) {
  getDeckFolderInfo(deckUrl);
  let dataset;
  try {
    dataset = await getSolidDataset(deckUrl, { fetch: getSolidFetch() });
  } catch (error) {
    // The library's own message is long and technical; say what it means for the user instead.
    const status = error.response?.status;
    if (status === 401 || status === 403) throw new Error("This deck is private. Ask its owner to make it public, or log in with an account that can see it.");
    if (status === 404) throw new Error("This deck doesn't exist. The link may be wrong, or the deck was deleted.");
    throw new Error("Couldn't open this deck. Check the link and your connection.");
  }
  return getDeckData(dataset, deckUrl);
}

// Turn a deck object into the Turtle entries to save: one for the deck, then a question and an answer per card.
function makeDeckThings(deckUrl, deck) {
  // The deck entry: name, description, creation date, and (for clones) the original it is based on.
  const deckThing = buildThing({ url: `${deckUrl}${DECK_SUFFIX}` })
    .addUrl("http://www.w3.org/1999/02/22-rdf-syntax-ns#type", `${SCHEMA}CreativeWork`)
    .setStringNoLocale(`${SCHEMA}name`, deck.name)
    .setStringNoLocale(`${SCHEMA}description`, deck.description ?? "")
    // A deck file written by something else may have no readable date: use today instead of crashing.
    .setDate(`${SCHEMA}dateCreated`, deck.dateCreated ? new Date(`${deck.dateCreated}T00:00:00.000Z`) : new Date());
  if (deck.isBasedOn) deckThing.setUrl(`${SCHEMA}isBasedOn`, deck.isBasedOn);

  const cardThings = [];
  // One question entry and one answer entry per card, numbered by position; the deck links to each card.
  deck.cards.forEach((card, index) => {
    const cardUrl = `${deckUrl}#card-${index + 1}`;
    const answerUrl = `${deckUrl}#answer-${index + 1}`;
    deckThing.addUrl(`${SCHEMA}hasPart`, cardUrl);
    const cardThing = buildThing({ url: cardUrl })
      .addUrl("http://www.w3.org/1999/02/22-rdf-syntax-ns#type", `${SCHEMA}Question`)
      .setStringNoLocale(`${SCHEMA}text`, card.front)
      .setInteger(`${SCHEMA}position`, index + 1)
      .setUrl(`${SCHEMA}acceptedAnswer`, answerUrl);
    if (card.image) cardThing.setUrl(`${SCHEMA}image`, card.image);
    const answerThing = buildThing({ url: answerUrl })
      .addUrl("http://www.w3.org/1999/02/22-rdf-syntax-ns#type", `${SCHEMA}Answer`)
      .setStringNoLocale(`${SCHEMA}text`, card.back);
    if (card.backImage) answerThing.setUrl(`${SCHEMA}image`, card.backImage);
    cardThings.push(cardThing.build(), answerThing.build());
  });
  // Build the deck entry last, once it links to all its cards.
  return [deckThing.build(), ...cardThings];
}

// Save a deck to its file. Creates the file the first time, replaces the content afterwards.
export async function saveDeck(deckUrl, deck, { imagesAccessPrepared = false } = {}) {
  getDeckFolderInfo(deckUrl);
  const fetch = getSolidFetch();
  let dataset;
  let existingDeck = true;
  try {
    // Existing file: load it and remove all old entries, so deleted cards don't linger.
    dataset = await getSolidDataset(deckUrl, { fetch });
    dataset = getThingAll(dataset).reduce(
      (current, thing) => removeThing(current, thing),
      dataset,
    );
  } catch (error) {
    if (error.response?.status !== 404) throw error; // only "file not found" means a new deck
    dataset = createSolidDataset();                  // a brand-new, empty file
    existingDeck = false;
  }

  const hasImages = deck.cards.some((card) => card.image && isOwnedDeckImage(deckUrl, card.image));
  if (hasImages && existingDeck && !imagesAccessPrepared) {
    const currentAccess = await getPublicAccess(deckUrl, { fetch });
    if (currentAccess) await setDeckImagesDefaultAccess(deckUrl, currentAccess.read);
  }

  // Add the new entries and upload the file after image permissions are ready.
  dataset = makeDeckThings(deckUrl, deck).reduce(setThing, dataset);
  await saveSolidDatasetAt(deckUrl, dataset, { fetch });
}

// Delete a deck, its images, and its public-index entry.
export async function deleteDeck(deckUrl) {
  const fetch = getSolidFetch();
  const { folderUrl } = getDeckFolderInfo(deckUrl);
  const imageUrls = await getDeckImageUrls(deckUrl);
  for (const imageUrl of imageUrls) {
    await deleteFile(imageUrl, { fetch });
  }
  await deleteFile(deckUrl, { fetch });

  await deleteContainer(folderUrl, { fetch });
  await removeFromIndex(deckUrl);
}

// Pick a file URL for a new deck: the name as a readable file name, with _2, _3... if it is taken.
export async function newDeckUrl(containerUrl, name) {
  // "Platform Basics!" -> "platform_basics"
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "deck";
  const fetch = getSolidFetch();
  const baseUrl = containerUrl.endsWith("/") ? containerUrl : `${containerUrl}/`;
  for (let suffix = 1; ; suffix++) {
    const folderName = suffix === 1 ? slug : `${slug}_${suffix}`;
    const folderUrl = new URL(`${folderName}/`, baseUrl).href;
    if (await resourceExists(folderUrl, fetch)) continue;

    await createContainerAt(folderUrl, { fetch });
    return new URL(`${folderName}.ttl`, folderUrl).href;
  }
}
