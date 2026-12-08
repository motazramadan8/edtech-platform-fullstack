from rest_framework.pagination import PageNumberPagination


class StandardResultsSetPagination(PageNumberPagination):
    """The default server pagination: 20 rows a page, `?page_size=` up to 100.

    Out-of-range or invalid page numbers (the last row of the last page was just deleted, or a reloaded
    `?page=` URL outlived its rows) are clamped to the nearest valid page instead of answering 404, and the
    envelope carries `page` (the page actually served) and `total_pages` next to `count/next/previous/results`.
    """
    page_size = 20
    page_size_query_param = 'page_size'
    max_page_size = 100

    def paginate_queryset(self, queryset, request, view=None):
        paginator = self.django_paginator_class(queryset, self.get_page_size(request))
        self.page = paginator.get_page(request.query_params.get(self.page_query_param))
        self.request = request
        return list(self.page)

    def get_paginated_response(self, data):
        response = super().get_paginated_response(data)
        response.data['page'] = self.page.number
        response.data['total_pages'] = self.page.paginator.num_pages
        return response


class OptionalPagination(StandardResultsSetPagination):
    """Server-side pagination that is opt-in per request.

    `?page=N` (optionally `&page_size=`) → the standard paginated envelope
    `{count, next, previous, results, page, total_pages}`. Without `page` the full list is returned as a
    plain array, so pickers/dropdowns that need every row keep working unchanged.
    """

    def paginate_queryset(self, queryset, request, view=None):
        if self.page_query_param not in request.query_params:
            return None
        return super().paginate_queryset(queryset, request, view)


def paginate_rows(request, rows, view=None):
    """Paginate an already-built list for APIViews. Returns a Response, or None when `?page` is absent."""
    paginator = OptionalPagination()
    page = paginator.paginate_queryset(rows, request, view)
    if page is None:
        return None
    return paginator.get_paginated_response(page)


def paginate_report_rows(request, payload, key='results'):
    """Opt-in paging of the one table inside a report payload: with `?page=` the `key` list becomes that page and
    `count/next/previous/page/total_pages` join the payload; without it the payload is returned unchanged."""
    paginator = OptionalPagination()
    page = paginator.paginate_queryset(payload[key], request)
    if page is None:
        return payload
    envelope = paginator.get_paginated_response(page).data
    return {**payload, **envelope}
