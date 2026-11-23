package app.howuliking;

/** Response sizes shared by all API instances for the paged endpoints in ADR 0004. */
public final class PageSizes {
    public static final int DIRECTORY = 20;
    public static final int ACTIVITY = 50;
    public static final int ROUNDS = 100;
    public static final int REPORTS = 100;

    private PageSizes() {}
}
