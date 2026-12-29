// Function to find the current program from a list of programs
export function findCurrentProgram(programs) {
    if (!programs || !Array.isArray(programs) || programs.length === 0) {
        return null;
    }

    const now = new Date();

    // Find a program that is currently airing
    return programs.find(program => {
        try {
            const startTime = new Date(program.start);
            const endTime = new Date(program.stop);

            // Check if current time is between start and end
            return startTime <= now && endTime >= now;
        } catch (error) {
            console.error('Error checking if program is current:', error, program);
            return false;
        }
    });
}

// Format date for display
export function formatDate(dateString) {
    if (!dateString) return 'Unknown';
    try {
        const date = new Date(dateString);
        if (isNaN(date.getTime())) {
            console.error('Invalid date string:', dateString);
            return 'Invalid Date';
        }
        
        // Format as "Apr 13, 2025"
        return date.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric'
        });
    } catch (e) {
        console.error('Error formatting date:', e, dateString);
        return 'Invalid date';
    }
}

// Format time for display (e.g., "8:30 PM")
export function formatTime(dateString) {
    if (!dateString) return 'Unknown';
    try {
        const date = new Date(dateString);
        if (isNaN(date.getTime())) {
            console.error('Invalid time string:', dateString);
            return 'Invalid Time';
        }
        
        // Format as "8:30 PM"
        return date.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
        });
    } catch (e) {
        console.error('Error formatting time:', e, dateString);
        return 'Invalid time';
    }
}
