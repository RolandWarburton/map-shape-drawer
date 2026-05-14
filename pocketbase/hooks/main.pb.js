onBootstrap((e) => {
    e.next();

    const superusers = $app.findCollectionByNameOrId("_superusers");
    if (superusers.authToken.duration !== 604800) {
        superusers.authToken.duration = 604800;
        $app.save(superusers);
        console.log("_superusers auth token duration set to 7 days");
    }

    let collection;
    try {
        collection = $app.findCollectionByNameOrId("shapes");
        console.log("shapes collection exists, listRule=" + JSON.stringify(collection.listRule));
    } catch (_) {
        collection = new Collection({
            name: "shapes",
            type: "base",
            fields: [{ name: "geometry", type: "json", required: true }],
        });
        console.log("Creating shapes collection");
    }

    collection.listRule = "";
    collection.viewRule = "";
    collection.createRule = "";
    collection.updateRule = "";
    collection.deleteRule = "";
    $app.save(collection);
    console.log("shapes collection rules set to open");
});

routerAdd("GET", "/api/maps-session", (e) => {
    if (!e.auth) {
        return e.json(401, { message: "Unauthorized" });
    }

    const apiKey = $os.getenv("GOOGLE_API_KEY");
    if (!apiKey) {
        return e.json(500, { message: "GOOGLE_API_KEY not configured" });
    }

    // Create a Google Maps tile session. The response JSON contains a `session`
    // token used by the frontend to fetch satellite tiles:
    // https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=<token>&key=<key>
    const res = $http.send({
        method: "POST",
        url: `https://tile.googleapis.com/v1/createSession?key=${apiKey}`,
        body: JSON.stringify({ mapType: "satellite", language: "en-US", region: "AU" }),
        headers: { "content-type": "application/json" },
        timeout: 30, // 30s
    });

    if (res.statusCode !== 200) {
        return e.json(502, { message: `Google session error: ${res.statusCode}` });
    }

    // res.json is the parsed response body: { session, expiry, tileWidth, tileHeight, imageFormat, mapType }
    return e.json(200, { session: res.json.session, key: apiKey });
});
