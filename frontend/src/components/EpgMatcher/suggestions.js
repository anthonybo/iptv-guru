// Potential EPG ids for a channel name: the name itself, cleaned variants, then its single words.
export function getEpgIdSuggestions(channelName, selectedChannel) {
    if (!channelName) return null;

    // Create normalized versions of the channel name
    const baseName = channelName.toLowerCase();
    const cleanedName = baseName.replace(/^[a-z]{2}\|\s+/i, ''); // Remove country prefix
    const cleanedNoHD = cleanedName.replace(/\s+(?:hd|uhd|4k|sd)$/i, ''); // Remove quality suffix
    const snakeCase = cleanedNoHD.replace(/\s+/g, '_').replace(/[^\w_]/g, '');

    // Extract individual words for better matching
    const words = cleanedNoHD.split(/\s+/).filter(word => word.length > 3);

    // Create suggestions
    const suggestions = [
        // Original name and ID
        { id: channelName, name: channelName },
        { id: selectedChannel.tvgId, name: `Original ID: ${selectedChannel.tvgId}` },

        // Cleaned versions
        { id: cleanedName, name: `${cleanedName} (no prefix)` },
        { id: cleanedNoHD, name: `${cleanedNoHD} (no HD)` },

        // Snake case variations
        { id: snakeCase, name: `${snakeCase} (snake_case)` },
        { id: `${snakeCase}.us`, name: `${snakeCase}.us (with US domain)` },

        // Words only (for partial matching)
        ...words.map(word => ({ id: word, name: `Word only: ${word}` }))
    ];

    // For US content, add more variation suggestions
    if (baseName.includes('us|')) {
        suggestions.push({ id: `US: ${cleanedNoHD}`, name: `US: ${cleanedNoHD}` });

        // Different domain variations
        suggestions.push({ id: `${cleanedNoHD.replace(/\s+/g, '')}.us`, name: `${cleanedNoHD.replace(/\s+/g, '')}.us` });
        suggestions.push({ id: `${cleanedNoHD.replace(/\s+/g, '.')}.us`, name: `${cleanedNoHD.replace(/\s+/g, '.')}.us` });

        // Try with different separators
        suggestions.push({ id: cleanedNoHD.replace(/\s+/g, '-'), name: `${cleanedNoHD.replace(/\s+/g, '-')} (with hyphens)` });
        suggestions.push({ id: cleanedNoHD.replace(/\s+/g, '.'), name: `${cleanedNoHD.replace(/\s+/g, '.')} (with dots)` });
    }

    // Filter unique suggestions by ID
    const uniqueSuggestions = suggestions.filter((suggestion, index, self) =>
        index === self.findIndex(s => s.id === suggestion.id)
    );

    return uniqueSuggestions;
}
