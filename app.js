/* ==========================================================
   GLOBALS
========================================================== */
var stops = []; // shared for "search with stops"
let city = localStorage.getItem("selectedCity") || "Hyderabad";

// Show city name if element exists
document.addEventListener("DOMContentLoaded", () => {
    const cityElem = document.getElementById("cityName");
    if (cityElem) cityElem.innerText = city;

    // Load stops only if page needs them
    loadStops();
});

/* ==========================================================
   DISTANCE FUNCTION (NEW ADDED)
========================================================== */
function distanceKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * Math.PI / 180) *
        Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLng / 2) ** 2;

    return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/* ==========================================================
   LOAD STOPS FROM BACKEND  (for search_with_stops.html)
========================================================== */
async function loadStops() {
    try {
        const url = `http://localhost:9099/api/stops/${city}`;
        const resp = await fetch(url);
        stops = await resp.json();
        console.log("Loaded stops:", stops);

        // If stops page inputs exist, wire autocomplete + datalist
        if (document.getElementById("fromStop")) {
            setupSearch("fromStop", "fromSuggestions");
            setupSearch("toStop", "toSuggestions");
            populateStopsToDatalist(stops);
        }
    } catch (err) {
        console.error("Error loading stops:", err);
    }
}

/* ==========================================================
   AUTOCOMPLETE FOR STOPS  (search_with_stops.html)
========================================================== */
function setupSearch(inputId, listId) {
    const input = document.getElementById(inputId);
    const list = document.getElementById(listId);

    if (!input || !list) return;

    input.addEventListener("input", () => {
        const text = input.value.toLowerCase();
        list.innerHTML = "";

        if (text.length < 2) return;

        const filtered = stops.filter(s =>
            s.stopName.toLowerCase().includes(text)
        );

        filtered.forEach(s => {
            const li = document.createElement("li");
            li.textContent = s.stopName;
            li.onclick = () => {
                input.value = s.stopName;
                list.innerHTML = "";
            };
            list.appendChild(li);
        });
    });
}

/* ==========================================================
   DATALIST POPULATION (search_with_stops.html)
========================================================== */
function populateStopsToDatalist(stopsArr) {
    const datalist = document.getElementById("stopList");
    if (!datalist) return;

    datalist.innerHTML = "";

    stopsArr.forEach(stop => {
        const opt = document.createElement("option");
        opt.value = stop.stopName;
        datalist.appendChild(opt);
    });
}

/* ==========================================================
   SEARCH BY STOPS  (search_with_stops.html)
========================================================== */
async function searchStops() {
    if (stops.length === 0) await loadStops();

    const from = document.getElementById("fromStop").value.trim();
    const to = document.getElementById("toStop").value.trim();
    const resultsDiv = document.getElementById("results");

    if (!from || !to) {
        resultsDiv.innerHTML = "Please enter both stops.";
        return;
    }

    resultsDiv.innerHTML = "Searching...";

    try {
        const url =
            `http://localhost:9099/api/routes/search/by-stops?city=${encodeURIComponent(city)}&fromStop=${encodeURIComponent(from)}&toStop=${encodeURIComponent(to)}`;

        const resp = await fetch(url);
        const routes = await resp.json();

        console.log("Routes by stops:", routes);

        if (!routes || routes.length === 0) {
            resultsDiv.innerHTML = "No routes found.";
            return;
        }

        const r = routes[0]; // first route
        resultsDiv.innerHTML = `
            <h3>Route Found</h3>
            <p><strong>Route:</strong> ${r.routeNumber}</p>
            <p><strong>Path:</strong> ${r.path.join(" → ")}</p>
        `;
    } catch (err) {
        console.error(err);
        resultsDiv.innerHTML = "Error connecting to backend.";
    }
}

/* ==========================================================
   GOOGLE GEOCODER (Maps JS, NOT fetch)
========================================================== */
function geocodeAddressWithGoogle(address) {
    return new Promise((resolve, reject) => {
        if (!window.google || !google.maps || !google.maps.Geocoder) {
            console.error("Google Maps JS not ready");
            return resolve(null);
        }

        const geocoder = new google.maps.Geocoder();

        geocoder.geocode({ address }, (results, status) => {
            console.log("Geocode response:", status, results);

            if (status === "OK" && results && results[0]) {
                const loc = results[0].geometry.location;
                resolve({
                    lat: loc.lat(),
                    lng: loc.lng()
                });
            } else {
                resolve(null);
            }
        });
    });
}

/* ==========================================================
   GOOGLE PLACES NEARBY SEARCH (bus_station)
   *** UPDATED WITH DISTANCE + 1KM FILTER ***
========================================================== */
async function getNearestBusStopFromPlaces(lat, lng) {
    const { Place } = google.maps.places;

    try {
        const result = await Place.searchNearby({
            fields: ["displayName", "location"],
            locationRestriction: {
                center: { lat, lng },
                radius: 3000
            },
            includedPrimaryTypes: ["bus_station"],
            maxResultCount: 15
        });

        console.log("Places Nearby v3 result:", result);

        if (!result.places || result.places.length === 0) return null;

        const stopsWithDistance = result.places.map(p => {
            const slat = p.location.lat();
            const slng = p.location.lng();
            return {
                name: p.displayName,
                lat: slat,
                lng: slng,
                distance: distanceKm(lat, lng, slat, slng)
            };
        });

        const within1Km = stopsWithDistance
            .filter(s => s.distance <= 1)
            .sort((a, b) => a.distance - b.distance);

        if (within1Km.length > 0) {
            return {
                type: "within_1km",
                stops: within1Km
            };
        }

        const closest = stopsWithDistance
            .sort((a, b) => a.distance - b.distance)
            .slice(0, 5);

        return {
            type: "no_nearby",
            stops: closest
        };

    } catch (e) {
        console.error("Places Nearby v3 error:", e);
        return null;
    }
}

/* ==========================================================
   SEARCH BY ADDRESS (search_with_address.html)
========================================================== */
async function searchAddressRoute() {
    const fromInput = document.getElementById("fromAddress");
    const toInput = document.getElementById("toAddress");
    const resultsDiv = document.getElementById("results");

    const fromAddress = fromInput.value.trim();
    const toAddress = toInput.value.trim();

    if (!fromAddress || !toAddress) {
        resultsDiv.innerHTML = "Please enter both addresses.";
        return;
    }

    const fromFull = `${fromAddress}, ${city}, India`;
    const toFull = `${toAddress}, ${city}, India`;

    resultsDiv.innerHTML = "📍 Geocoding addresses...";

    const fromLoc = await geocodeAddressWithGoogle(fromFull);
    const toLoc = await geocodeAddressWithGoogle(toFull);

    if (!fromLoc || !toLoc) {
        resultsDiv.innerHTML = "❌ Unable to geocode one or both addresses.";
        return;
    }

    resultsDiv.innerHTML = "🚌 Finding nearby bus stops...";

    const [nearestFrom, nearestTo] = await Promise.all([
        getNearestBusStopFromPlaces(fromLoc.lat, fromLoc.lng),
        getNearestBusStopFromPlaces(toLoc.lat, toLoc.lng)
    ]);

    if (!nearestFrom || !nearestTo) {
        resultsDiv.innerHTML = "❌ No real bus stops found near one or both addresses.";
        return;
    }

    /* ============ RENDER NEW MULTI-STOP & DISTANCE UI ============ */
    function renderStops(title, data) {
        let html = `<h3>${title}</h3>`;

        if (data.type === "within_1km") {
            html += `<p>Stops within 1 km:</p>`;
        } else {
            html += `<p>No stops within 1 km. Showing closest:</p>`;
        }

        data.stops.forEach(s => {
            html += `
                <p>
                    <strong>${s.name}</strong><br>
                    Distance: ${s.distance.toFixed(2)} km<br>
                   
                </p>
            `;
        });

        return html;
    }

    resultsDiv.innerHTML = `
        ${renderStops("From Address", nearestFrom)}
        <hr>
        ${renderStops("To Address", nearestTo)}
        <hr>
        <p>Searching for routes between these stops is not wired to your JSON yet.</p>
    `;
}
